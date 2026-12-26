"""Blender 5.3 background layer exporter and self-contained pendulum example.

Run Blender with --background --factory-startup --disable-autoexec
--python-exit-code 1 --python blender_layers.py -- --help
"""
import argparse
import json
import math
import re
import sys
from pathlib import Path

import bpy
from bpy_extras.object_utils import world_to_camera_view
from mathutils import Vector


def size(text):
    match = re.fullmatch(r'([1-9][0-9]*)[xX×]([1-9][0-9]*)', text)
    if not match:
        raise argparse.ArgumentTypeError('Dimensions must look like 1600x1280.')
    return tuple(map(int, match.groups()))


def parse_frames(text):
    result = []
    for block in text.split(','):
        numbers = [int(n) for n in block.split(':')]
        if len(numbers) == 1:
            result.extend(numbers)
        elif len(numbers) in (2, 3):
            start, end = numbers[:2]
            step = numbers[2] if len(numbers) == 3 else 1
            if step < 1 or end < start:
                raise ValueError('Frames must ascend, with a positive step.')
            result.extend(range(start, end + 1, step))
        else:
            raise ValueError('Use 1,31,61 or an inclusive range 1:61:30.')
    return list(dict.fromkeys(result))


def arguments():
    p = argparse.ArgumentParser(description=__doc__)
    source = p.add_mutually_exclusive_group()
    source.add_argument('--demo', const='pendulum', nargs='?', choices=['pendulum'])
    source.add_argument('--blend', type=Path, help='Local, trusted .blend to read without saving.')
    p.add_argument('--out', required=True, type=Path)
    p.add_argument('--layers', help='Ordered list, e.g. back=Stand,moving=Mass,front=Bolt.')
    p.add_argument('--anchors', help='List of Empty objects, e.g. pivot=Pivot,bob=Bob.')
    p.add_argument('--camera', help='Explicit camera name, otherwise use the active timeline camera.')
    p.add_argument('--frames', type=parse_frames, help='1,31,61 or 1:61:30, end included.')
    p.add_argument('--size', type=size, help='PNG dimensions in pixels. Defaults to full scene size.')
    p.add_argument('--viewbox', type=size, help='Logical SVG width and height.')
    p.add_argument('--samples', type=int, default=32, help='Cycles samples per pixel.')
    p.add_argument('--engine', choices=['CYCLES','BLENDER_EEVEE','scene'], default='CYCLES')
    p.add_argument('--force', action='store_true', help='Replace existing generated outputs.')
    p.add_argument('--allow-empty', action='store_true', help='Allow intentionally transparent frames.')
    return p.parse_args(sys.argv[sys.argv.index('--')+1:] if '--' in sys.argv else [])


def build_pendulum():
    """Model in metres, authoring coordinates in the 800 × 640 front view."""
    if bpy.data.filepath or '--factory-startup' not in sys.argv:
        raise RuntimeError('Use --factory-startup with no existing project for the demo.')
    for ob in list(bpy.data.objects):
        bpy.data.objects.remove(ob, do_unlink=True)
    for coll in list(bpy.data.collections):
        bpy.data.collections.remove(coll)
    sc = bpy.context.scene
    sc.name = 'Simple pendulum'
    sc.unit_settings.system = 'METRIC'
    sc.render.resolution_x, sc.render.resolution_y = 1600, 1280
    sc.render.fps = 60
    sc.frame_start, sc.frame_end = 1, 243
    sc.view_settings.view_transform = 'Standard'
    sc.view_settings.exposure = -.22
    sc.render.engine = 'CYCLES'
    sc.render.filepath = '//frames/pendulum-'
    sc.render.film_transparent = True
    sc['html_layers'] = 'stand,swing,cap'
    sc['html_anchors'] = 'pivot,bob'
    sc['html_viewbox'] = '800x640'
    length, gravity, amplitude = 1.0, 9.80665, 10.0
    sc['pendulum_length_m'] = length
    sc['pendulum_gravity_m_s2'] = gravity
    sc['pendulum_amplitude_deg'] = amplitude
    sc['model'] = 'Point mass at bob centre. Inextensible massless string. No drag.'
    collections = {}
    for name in ('stand','swing','cap','rig','studio'):
        collections[name] = bpy.data.collections.new(name)
        sc.collection.children.link(collections[name])

    def link(name, data=None, layer='stand'):
        ob = bpy.data.objects.new(name, data)
        collections[layer].objects.link(ob)
        return ob

    def position(x, y, depth):
        return Vector(((x-400)/400, depth/400, (320-y)/400))

    def material(name, colour, roughness=.35, metal=.1):
        mat = bpy.data.materials.new(name)
        rgba = tuple(colour if isinstance(colour, tuple) else (colour,)*3)+(1,)
        mat.diffuse_color = rgba
        if mat.node_tree is None:
            mat.use_nodes = True
        shader = mat.node_tree.nodes.get('Principled BSDF')
        shader.inputs['Base Color'].default_value = rgba
        shader.inputs['Roughness'].default_value = roughness
        shader.inputs['Metallic'].default_value = metal
        return mat

    ivory = material('Ceramic white', .67, .48)
    chalk = material('Enamel', .79, .51)
    rubber = material('Elastomer', .009, .6)
    graphite = material('Graphite', .038, .34, .32)
    gunmetal = material('Gunmetal', .088, .32, .54)
    silver = material('Satin steel', .37, .28, .64)
    bright = material('Bright steel', .52, .23, .72)
    cord = material('Silk cord', .022, .74, .02)
    orange = material('Orange index', (.89,.165,.021), .4, .05)

    def finish(obj, mat, bevel=0, smooth=False):
        obj.data.materials.append(mat)
        if smooth:
            for face in obj.data.polygons:
                face.use_smooth = True
        if bevel > 0:
            mod = obj.modifiers.new('Machined edge','BEVEL')
            mod.width = bevel/400
            mod.segments = 4
            mod.limit_method = 'ANGLE'
            mod.harden_normals = True
            obj.modifiers.new('Face normals','WEIGHTED_NORMAL').keep_sharp = True
        return obj

    def mesh(name, vertices, faces, mat, bevel=0, layer='stand'):
        data = bpy.data.meshes.new(name)
        data.from_pydata(vertices,[],faces)
        data.update()
        return finish(link(name,data,layer),mat,bevel)

    def slab(name, x, y, depth, w, h, d, mat, edge=1.5, layer='stand'):
        pts = [(a*w/800,b*d/800,c*h/800) for c in (-1,1) for b in (-1,1) for a in (-1,1)]
        faces = [(0,2,3,1),(4,5,7,6),(0,1,5,4),(3,2,6,7),(1,3,7,5),(2,0,4,6)]
        ob = mesh(name,pts,faces,mat,edge,layer)
        ob.location = position(x,y,depth)
        return ob

    def cylinder(name, x, y, depth, radius, height, mat, axis='Z', edge=1, layer='stand', n=96):
        rotation = (math.pi/2,0,0) if axis=='Y' else (0,0,0)
        bpy.ops.mesh.primitive_cylinder_add(vertices=n, radius=radius/400, depth=height/400,
            rotation=rotation, location=position(x,y,depth))
        ob = bpy.context.object
        for c in list(ob.users_collection):
            c.objects.unlink(ob)
        collections[layer].objects.link(ob)
        ob.name = name
        if n>10:
            for face in ob.data.polygons:
                face.use_smooth = len(face.vertices)==4
        return finish(ob,mat,edge)

    def screw(x,y,d,r=6):
        cylinder('Flush washer',x,y,d,r,2,gunmetal,'Y',.5)
        cylinder('Socket head',x,y,d-1.8,r*.76,2,silver,'Y',.4)
        cylinder('Hex socket',x,y,d-3,r*.41,.6,rubber,'Y',.1,n=6)

    # Base rail, feet and the slotted depth stop.
    for x in (124,656):
        slab('Foot',x,610,55,74,13,128,rubber,3)
        slab('Foot plate',x,604,55,78,5,128,gunmetal,1)
    slab('Bench rail',390,596,55,632,20,140,gunmetal,4)
    slab('Rail facing',390,590,55,634,14,142,silver,3)
    slab('Rail lip',390,582,55,640,8,144,ivory,2)
    slab('Graduated strip',390,590,-17.5,547,7,1.4,graphite,.35)
    for k in range(-25,26):
        height = 5 if k%5==0 else 2.7
        slab('Datum',400+k*10,587.4+height/2,-18.4,1 if k%5 else 1.45,height,.35,
              orange if not k else chalk,0)
    for x in (94,686):
        screw(x,591,-17,4.4)
    cylinder('Column foot',155,573,54,54,10,graphite,edge=2)
    cylinder('Flange',155,565,54,50,7,silver,edge=1)
    cylinder('Flange shoulder',155,552,54,33,21,gunmetal,edge=3)
    cylinder('Flange lock',155,539,54,27,7,bright)
    cylinder('Column',155,303,54,16,482,silver,edge=1.5)
    cylinder('Column plug',155,61,54,19,9,graphite,edge=2)
    cylinder('Column cap',155,56,54,14,3,bright)
    for y in (163,522):
        cylinder('Locking collar',155,y,54,20,10,gunmetal)
        cylinder('Chrome land',155,y-5,54,19.5,2,silver,edge=.4)

    # Two-part cantilever and a rigid gusset, all behind the string plane.
    slab('Upper yoke',155,111,53,74,83,68,graphite,6)
    slab('Arm body',300,111,51,279,39,44,ivory,4)
    slab('Arm sole',300,131,51,273,5,44,gunmetal,1)
    slab('Arm inlay',299,112,27.8,199,3,2,silver,.6)
    slab('Clamp face',155,111,16,67,74,9,silver,4)
    slab('Clamp plate',155,111,9,61,68,7,gunmetal,3)
    for x in (137,173):
        for y in (90,132):
            screw(x,y,4.2,5.7)
    slab('Gusset',215,166,55,129,14,21,silver,2.5).rotation_euler.y=-math.pi/4
    cylinder('Brace collar',155,210,54,23,24,graphite,edge=3)
    screw(155,210,30,6)
    slab('Pivot seat',400,112,39,68,62,53,gunmetal,7)
    cylinder('Back bearing',400,112,10,28,15,silver,'Y',2)
    cylinder('Fixed axle',400,112,-5,10,28,graphite,'Y',1)
    screw(211,112,26,6)

    # A pair of radial webs connects the arc plate to the bearing housing.
    for side in (-1,1):
        a=math.radians(31)*side
        web=slab('Arc support',400+39*math.sin(a),112+39*math.cos(a),32,9,50,12,gunmetal,1)
        web.rotation_euler.y=-a
        screw(400+53*math.sin(a),112+53*math.cos(a),16.8,2.45)

    # Angular scale cut on a thin annulus. The fixed centre is its true origin.
    count = 112
    vs,fs=[],[]
    for i in range(count+1):
        a = math.radians(-40+80*i/count)
        for depth,r in ((17,49),(17,76),(28,76),(28,49)):
            vs.append(position(400+r*math.sin(a),112+r*math.cos(a),depth))
        if i:
            for j in range(4):
                p,q=4*(i-1)+j,4*(i-1)+(j+1)%4
                fs.append((p,p+4,q+4,q))
    fs.extend([(0,1,2,3),tuple(range(4*count+3,4*count-1,-1))])
    mesh('Arc plate',vs,[tuple(reversed(face)) for face in fs],ivory,.9)
    for k in range(-18,19):
        a = math.radians(k*2)
        h = 13 if k%5==0 else 6
        r = 72-h/2
        tick=slab('Arc graduation',400+r*math.sin(a),112+r*math.cos(a),16.2,
                  1.6 if k%5==0 else .95,h,.7,orange if k==0 else graphite,.1)
        tick.rotation_euler.y = -a

    pivot = link('pivot',layer='rig')
    pivot.location = position(400,112,-14)
    pivot.empty_display_size=.04
    bob = link('bob',layer='rig')
    bob.parent = pivot
    bob.location = (0,0,-length)
    bob.empty_display_size=.04
    # The bob radius is enlarged for projection. Its centre determines L.
    cylinder('String',400,302,-14,1.75,380,cord,edge=.1,layer='swing',n=36)
    for y,r,h,m in [(453,4,12,gunmetal),(460,6,5,silver),(464,9,7,graphite),(467,11,4,bright)]:
        cylinder('Ferrule',400,y,-14,r,h,m,edge=.6,layer='swing')
    bpy.ops.mesh.primitive_uv_sphere_add(segments=128,ring_count=80,radius=.12,
                                       location=position(400,512,-14))
    ball=bpy.context.object
    for c in list(ball.users_collection):
        c.objects.unlink(ball)
    collections['swing'].objects.link(ball)
    ball.name='Ball'
    finish(ball,gunmetal,smooth=True)
    cylinder('Centre recess',400,512,-61.7,9,2,graphite,'Y',.4,'swing')
    cylinder('Centre mark',400,512,-63.1,6.8,1.7,orange,'Y',.5,'swing')
    for ob in collections['swing'].objects:
        ob.location -= pivot.location
        ob.parent = pivot
    for d,r,h,m in [(-19,22,6,graphite),(-23,19,5,silver),(-26,15,3,gunmetal),
                    (-29,8,4,orange),(-31,3.5,1,graphite)]:
        cylinder('Pivot cap',400,112,d,r,h,m,'Y',.45,'cap')

    # Integrate theta'' = -(g/L) sin(theta) with a small fixed RK4 substep.
    # Each Blender key is a rotation of a single rigid hierarchy.
    angle=0.0
    speed=2*math.sqrt(gravity/length)*math.sin(math.radians(amplitude)/2)
    h=1/(sc.render.fps*8)
    acc=lambda a: -gravity/length*math.sin(a)
    for frame in range(sc.frame_start,sc.frame_end+1):
        pivot.rotation_euler.y=-angle
        pivot.keyframe_insert(data_path='rotation_euler',index=1,frame=frame)
        for _ in range(8):
            q1,r1=speed,acc(angle)
            q2,r2=speed+h*r1/2,acc(angle+h*q1/2)
            q3,r3=speed+h*r2/2,acc(angle+h*q2/2)
            q4,r4=speed+h*r3,acc(angle+h*q3)
            angle+=h*(q1+2*q2+2*q3+q4)/6
            speed+=h*(r1+2*r2+2*r3+r4)/6
    for layer in pivot.animation_data.action.layers:
        for strip in layer.strips:
            for bag in strip.channelbags:
                for fc in bag.fcurves:
                    for key in fc.keyframe_points:
                        key.interpolation='LINEAR'
    for frame,tag in [(1,'Equilibrium'),(31,'Right'),(91,'Left')]:
        sc.timeline_markers.new(tag,frame=frame)
    sc.frame_set(1)
    camera=link('Camera_Ortho',bpy.data.cameras.new('Camera_Ortho'),'studio')
    camera.data.type='ORTHO'
    camera.data.ortho_scale=2
    camera.location=(0,-6,0)
    camera.rotation_euler=(math.pi/2,0,0)
    sc.camera=camera
    world=sc.world=bpy.data.worlds.new('Studio')
    if world.node_tree is None:
        world.use_nodes=True
    bg=world.node_tree.nodes.get('Background')
    bg.inputs[0].default_value=(.56,.56,.56,1)
    bg.inputs[1].default_value=.72
    for name,loc,energy,w,d in [
        ('Key',(-1.8,-2.6,2.3),98,2,.76),
        ('Fill',(2.3,-2.1,.7),55,1.4,2.4),
        ('Edge',(.9,1.55,1.8),115,1.8,.58),
        ('Column highlight',(-2.8,-.9,-.3),32,.36,2.4)]:
        lamp=link(name,bpy.data.lights.new(name,'AREA'),'studio')
        lamp.data.energy=energy
        lamp.data.shape='RECTANGLE'
        lamp.data.size=w
        lamp.data.size_y=d
        lamp.location=loc
        lamp.rotation_euler=(-lamp.location).to_track_quat('-Z','Y').to_euler()
    for obj in bpy.context.selected_objects:
        obj.select_set(False)
    bpy.context.view_layer.objects.active=pivot
    pivot.select_set(True)
    # Prevent the factory Shading workspace from embedding a user home directory.
    for screen in bpy.data.screens:
        for area in screen.areas:
            for space in area.spaces:
                if space.type=='FILE_BROWSER' and space.params is not None:
                    space.params.directory=b'//'+b'./'*128
                    space.params.directory=b'//'
                    space.params.filename=''
            if area.type=='VIEW_3D':
                space=area.spaces.active
                space.region_3d.view_perspective='CAMERA'
                space.overlay.show_overlays=False
                space.shading.color_type='MATERIAL'
                space.shading.show_cavity=True
    return sc


def named_list(spec,kind):
    result={}
    for item in spec.split(',') if spec else []:
        alias,_,name=item.strip().partition('=')
        alias=alias.strip()
        name=(name or alias).strip()
        if not alias or alias in ('.','..') or not re.fullmatch(r'[\w. -]+',alias):
            raise ValueError(f'Use a simple {kind} alias in alias=Name, got {alias!r}.')
        if alias.casefold() in {k.casefold() for k in result}:
            raise ValueError(f'Duplicate {kind} alias {alias!r}.')
        result[alias]=name
    return result


def vector(values,digits=8):
    return [round(float(v),digits) for v in values]


def project_frame(sc,camera,objects,viewbox,width,height):
    deps=bpy.context.evaluated_depsgraph_get()
    cam=camera.evaluated_get(deps)
    if cam.data.type not in ('ORTHO','PERSP'):
        raise ValueError('Only orthographic and perspective camera projection is supported.')
    anchors={}
    for key,obj in objects.items():
        point=obj.evaluated_get(deps).matrix_world.translation
        p=world_to_camera_view(sc,cam,point)
        anchors[key]=dict(world=vector(point), xy=vector((p.x*viewbox[0],(1-p.y)*viewbox[1]),3),
                          pixel=vector((p.x*width,(1-p.y)*height),3),depth=round(p.z,8),
                          in_frame=bool(0<=p.x<=1 and 0<=p.y<=1 and cam.data.clip_start<=p.z<=cam.data.clip_end))
    info=dict(name=camera.name,type=cam.data.type,
              world_matrix=[vector(row) for row in cam.matrix_world],
              shift=vector((cam.data.shift_x,cam.data.shift_y)),
              clip=vector((cam.data.clip_start,cam.data.clip_end)))
    if cam.data.type=='ORTHO':
        info['ortho_scale']=cam.data.ortho_scale
    else:
        info.update(lens_mm=cam.data.lens,sensor_fit=cam.data.sensor_fit,
                    sensor_mm=vector((cam.data.sensor_width,cam.data.sensor_height)))
    return info,anchors


def configure(sc,options):
    render=sc.render
    render.resolution_percentage=100
    if options.size:
        render.resolution_x,render.resolution_y=options.size
    render.film_transparent=True
    render.use_border=False
    render.use_multiview=False
    render.use_compositing=False
    render.use_sequencer=False
    render.use_stamp=False
    for option in dir(render):
        if option.startswith('use_stamp_'):
            setattr(render,option,False)
    render.image_settings.file_format='PNG'
    render.image_settings.color_mode='RGBA'
    render.image_settings.color_depth='8'
    render.image_settings.compression=75
    render.dither_intensity=0
    if options.engine!='scene':
        render.engine=options.engine
    if render.engine=='CYCLES':
        sc.cycles.device='CPU'
        sc.cycles.samples=options.samples
        sc.cycles.use_denoising=True
        sc.cycles.denoiser='OPENIMAGEDENOISE'
        sc.cycles.max_bounces=5
        sc.cycles.diffuse_bounces=3
        sc.cycles.glossy_bounces=3


def main():
    args=arguments()
    if not bpy.app.background or '--disable-autoexec' not in sys.argv:
        raise RuntimeError('Use --background --disable-autoexec.')
    if args.samples<1:
        raise ValueError('The sample count must be positive.')
    out=args.out.resolve()
    out.mkdir(parents=True,exist_ok=True)
    if args.demo:
        sc=build_pendulum()
    else:
        if args.blend:
            source=args.blend.resolve(strict=True)
            if source.suffix.lower()!='.blend':
                raise ValueError('Expected a .blend project.')
            bpy.ops.wm.open_mainfile(filepath=str(source),load_ui=False,use_scripts=False)
        if not bpy.data.filepath:
            raise ValueError('Choose --blend path/to/file.blend or --demo pendulum.')
        sc=bpy.context.scene
    configure(sc,args)
    width,height=sc.render.resolution_x,sc.render.resolution_y
    viewbox=args.viewbox or size(sc.get('html_viewbox',f'{width}x{height}'))
    if abs(sc.render.pixel_aspect_x-sc.render.pixel_aspect_y)>1e-5:
        raise ValueError('Use square pixels for registration in HTML.')
    if viewbox[0]*height!=viewbox[1]*width:
        raise ValueError('The output and viewBox must have the same aspect ratio.')
    layers=named_list(args.layers or sc.get('html_layers',''),'layer')
    if not layers:
        for coll in sc.collection.children:
            if any(o.type not in ('EMPTY','CAMERA','LIGHT','SPEAKER','ARMATURE') for o in coll.all_objects):
                layers.update(named_list(coll.name,'layer'))
    if not layers:
        raise ValueError('Create named renderable collections or provide --layers.')
    groups={c.name:c for c in sc.collection.children_recursive}
    members={}
    for alias,name in layers.items():
        if name not in groups:
            raise ValueError(f'Collection {name!r} is missing from the active scene.')
        members[alias]=set(groups[name].all_objects)
    names=named_list(args.anchors or sc.get('html_anchors',''),'anchor')
    if not names and args.anchors is None:
        names={o.name:o.name for o in sc.objects if o.type=='EMPTY' and o.instance_type=='NONE'}
    objects={}
    for alias,name in names.items():
        obj=sc.objects.get(name)
        if obj is None or obj.type!='EMPTY':
            raise ValueError(f'Anchor {name!r} must be an Empty in the active scene.')
        objects[alias]=obj
    if args.camera:
        camera=sc.objects.get(args.camera)
        if not camera or camera.type!='CAMERA':
            raise ValueError('Camera not found.')
        for mark in sc.timeline_markers:
            mark.camera=None
        sc.camera=camera
    frames=args.frames or [sc.frame_current]
    paths={(f,key):out/(key+'.png' if len(frames)==1 else f'{key}-{f:04d}.png')
           for f in frames for key in layers}
    manifest=out/'layers.json'
    project=out/'pendulum.blend'
    for file in [manifest,*paths.values(),*([project] if args.demo else [])]:
        if file.is_symlink() or (file.exists() and not args.force):
            raise FileExistsError(f'{file.name} exists. Use a fresh output directory.')
    if args.demo:
        bpy.context.preferences.filepaths.file_preview_type='NONE'
        bpy.context.preferences.filepaths.save_version=0
        bpy.ops.wm.save_as_mainfile(filepath=str(project),compress=True)
    data=dict(schema='blender-layers/1',blender=bpy.app.version_string,engine=sc.render.engine,
              size=[width,height],viewBox=[0,0,*viewbox],origin='top-left',fps=sc.render.fps/sc.render.fps_base,
              layers=[dict(id=k,collection=v) for k,v in layers.items()],frames=[])
    if args.demo:
        data['model']=dict(type='simple-pendulum',length_m=sc['pendulum_length_m'],
                           gravity_m_s2=sc['pendulum_gravity_m_s2'],
                           amplitude_deg=sc['pendulum_amplitude_deg'],positive='right')
    drawable=[o for o in sc.objects if o.type not in ('CAMERA','LIGHT','SPEAKER','ARMATURE')
              and (o.type!='EMPTY' or o.instance_type!='NONE')]
    for f in frames:
        sc.frame_set(f)
        if not sc.camera:
            raise ValueError('The scene needs an active camera.')
        info,anchors=project_frame(sc,sc.camera,objects,viewbox,width,height)
        frame=dict(frame=f,camera=info,anchors=anchors,files={})
        hidden={o:o.hide_render for o in drawable}
        try:
            for alias,selected in members.items():
                for ob in drawable:
                    ob.hide_render=hidden[ob] or ob not in selected
                path=paths[f,alias]
                sc.render.filepath=str(path)
                print('Render',alias,'frame',f,flush=True)
                bpy.ops.render.render(write_still=True)
                img=bpy.data.images.load(str(path),check_existing=False)
                try:
                    if tuple(img.size)!=(width,height):
                        raise ValueError('Unexpected output size.')
                    if not args.allow_empty:
                        import numpy as np
                        pix=np.empty(width*height*4,dtype=np.float32)
                        img.pixels.foreach_get(pix)
                        if not np.any(pix[3::4]>.001):
                            raise ValueError(f'{path.name} is empty. Check collection visibility or pass --allow-empty.')
                finally:
                    bpy.data.images.remove(img)
                frame['files'][alias]=path.name
        finally:
            for ob,hidden_state in hidden.items():
                ob.hide_render=hidden_state
        data['frames'].append(frame)
    manifest.write_text(json.dumps(data,ensure_ascii=False,indent=2,allow_nan=False)+'\n',encoding='utf-8')
    print('Wrote',manifest.name,flush=True)


if __name__=='__main__':
    main()
