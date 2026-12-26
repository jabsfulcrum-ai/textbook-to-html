"""Synthetic examples. No original course files, credentials or online access."""
from argparse import Namespace
from pathlib import Path
import contextlib
import io
import sys
import tempfile
import unittest
sys.path.insert(0, str(Path(__file__).resolve().parents[1]/'skills/textbook-to-html/scripts'))
from book_review import encode, load, read_reply, run, snapshot, verify


def scene(topic, prefix):
    return dict(topic=topic, id='E01', screen=prefix+'E01', title='比较读数', body='测量 2 mol 气体。')


class TestBook(unittest.TestCase):
    def setUp(self):
        self.rows = [scene('2.1','AA'),scene('2.10','AB'),scene('7.1','BA')]
        self.codes = dict(zip(['2','7'],['alpha','beta']))
        self.reply = '\n'.join(['Sample v1','AAE01|title|对照仪表读数','KEEP §2.10',
                                '本章校验 2 alpha ABE01','KEEP §7.1','本章校验 7 beta BAE01','全文审完'])

    def parse(self, text):
        return read_reply(self.rows,'Sample v1',self.codes,text)

    def test_wrong_or_incomplete_reply(self):
        self.assertEqual(len(self.parse(self.reply)),1)
        for a,b in [('v1','v2'),('alpha','beta'),('ABE01','AAE01'),('KEEP §2.10',''),
                    ('KEEP §2.10','KEEP §2.10\nKEEP §2.10'),('AAE01','BAE01'),('title','answer'),
                    ('KEEP §2.10','KEEP §2.1\nKEEP §2.10'),('全文审完',''),('对照仪表读数','<script>'),
                    ('KEEP §2.10','AAE01|title|再次比较\nKEEP §2.10')]:
            with self.subTest(a=a,b=b), self.assertRaises(ValueError):
                self.parse(self.reply.replace(a,b))

    def test_only_screen_fields(self):
        for change in [dict(id=''),dict(notes='教师备注'),dict(title='https://example.org'),
                       dict(topic=2.1),dict(body='不完整|字段'),dict(screen='ABE01')]:
            with self.assertRaises(ValueError):
                snapshot([{**self.rows[0],**change},*self.rows[1:]])

    def test_explicit_decisions_and_measurements(self):
        p = self.parse(self.reply.replace('title|对照仪表读数','body|测量 3 mol 气体。'))
        row = list(p.values())[0]
        self.assertTrue(row['literalChange'])
        d = dict(**{**row,'action':'exact','final':row['new'],'decision':'复算'})
        final = [{**self.rows[0],'body':row['new']},*self.rows[1:]]
        applied = [{**row,'source':'gemini-exact'}]
        with self.assertRaises(ValueError):
            verify(self.rows,p,[d],final,applied)
        keep = {**d,'action':'retain','final':row['old'],'decision':'物质的量必须不变'}
        self.assertEqual(verify(self.rows,p,[keep],self.rows,[])['changedFields'],0)
        for bad in [[],[keep,keep],[dict(keep,old='其他')],[dict(keep,decision='')]]:
            with self.assertRaises(ValueError):
                verify(self.rows,p,bad,self.rows,[])
        with self.assertRaises(ValueError):
            verify(self.rows,p,[keep],final,[])
        with self.assertRaises(ValueError):
            verify(self.rows,p,[keep],self.rows[::-1],[])

    def test_round_trip_and_binding(self):
        with tempfile.TemporaryDirectory() as name, contextlib.redirect_stdout(io.StringIO()):
            f = Path(name)
            def write(k,v):
                (f/k).write_text(v if isinstance(v,str) else encode(v),encoding='utf-8')
            def do(mode):
                run(Namespace(folder=f,mode=mode,task='Sample',version='v1'))
            write('frozen.json',self.rows)
            do('prepare')
            meta = load(f/'manifest.json')
            raw = self.reply.replace('alpha',meta['codes']['2']).replace('beta',meta['codes']['7'])
            write('response.txt',raw)
            do('check')
            templates = load(f/'decisions-template.json')
            d = dict(templates[0],action='exact',decision='比较两次测量',final='对照仪表读数')
            write('review-decisions.json',[d])
            extra = dict(topic='7.1',id='E01',field='title',old='比较读数',new='比较电流',source='science',reason='指出读数对象')
            write('applied.json',[dict(d,source='gemini-exact'),extra])
            write('final.json',[dict(self.rows[0],title=d['final']),self.rows[1],dict(self.rows[2],title=extra['new'])])
            do('verify')
            for k,v in [('response.txt',raw+'\n'),('brief.txt','改稿'),('frozen.json',self.rows[:2]),('applied.json',[])]:
                prev=(f/k).read_bytes()
                write(k,v)
                with self.assertRaises(ValueError):
                    do('verify')
                (f/k).write_bytes(prev)
