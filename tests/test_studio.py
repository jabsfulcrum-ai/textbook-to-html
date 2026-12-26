"""Offline regression checks, using only original synthetic content."""
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

SCRIPTS = Path(__file__).resolve().parents[1] / "skills/textbook-to-html/scripts"
sys.path.insert(0, str(SCRIPTS))
from example import book, scripts
from studio import main, outputs, read, write


class CourseTest(unittest.TestCase):
    def run_cli(self, *args):
        with mock.patch.object(sys, "argv", ["studio.py", *map(str, args)]):
            main()

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.pdf = self.root / "sample.pdf"
        self.job = self.root / "job"
        book(self.pdf, None)
        self.run_cli("prepare", self.pdf, "--out", self.job, "--chapter", "2")
        self.path = self.job / "chapters/01/lesson.json"
        self.lesson = read(self.path)
        self.lesson.update(goal="比较周期", scenes=scripts()[1])
        self.lesson["scenes"][0].update(notes="private-teacher-marker", body="</script><script>window.leak=1</script>")
        write(self.path, self.lesson)

    def test_resume(self):
        self.assertEqual([p["page"] for p in read(self.job/"source.json")["pages"]], [3,4])
        self.run_cli("prepare", self.pdf, "--out", self.job, "--chapter", "2")
        self.assertEqual(read(self.path), self.lesson)
        with self.assertRaises(ValueError):
            self.run_cli("prepare", self.pdf, "--out", self.job, "--chapter", "1")

    def test_edition(self):
        editions = outputs(self.job)
        self.assertNotIn(b"private-teacher-marker", editions["student.html"])
        self.assertIn(b"private-teacher-marker", editions["teacher.html"])
        self.assertNotIn(b"<script>window.leak", editions["student.html"])
        self.assertNotIn(self.lesson["source_sha256"].encode(), editions["teacher.html"])
        self.run_cli("build", self.job)
        self.assertFalse(read(self.job/"coverage.json")["chapters"][0]["uncited"])
        with self.assertRaises(FileNotFoundError):
            self.run_cli("package", self.job)

    def test_contract(self):
        for i, k, bad in [(0,"pages",[1]),(1,"id","s1"),(2,"points",[[1,1],[1,2]]),
                          (3,"correct",9),(3,"ref","s5"),(4,"ref","s2"),(4,"notes","")]:
            with self.subTest(i=i,k=k):
                lesson = read(self.path)
                lesson["scenes"][i][k] = bad
                write(self.path, lesson)
                with self.assertRaises(ValueError):
                    outputs(self.job)
                write(self.path, self.lesson)

    def test_gemini_local(self):
        # Simulated return, never send the content anywhere.
        self.lesson["scenes"][0]["body"] = "摆长为 1 m。"
        write(self.path, self.lesson)
        handoff = self.root / "handoff"
        reply = self.root / "reply.json"
        def run(*args):
            return subprocess.run([sys.executable,"-B",str(SCRIPTS/"gemini.py"),*args],
                                  capture_output=True,text=True)
        test = run("prepare",self.path,"--out",handoff,"--task","DEMO-02","--version","v1")
        self.assertEqual(test.returncode,0,test.stderr)
        self.assertNotIn("private-teacher-marker",(handoff/"brief.txt").read_text())
        data = read(handoff/"manifest.json")["meta"]
        data["scenes"] = [{k:s[k] for k in ("id","title","body")} for s in self.lesson["scenes"]]
        data["scenes"][0]["body"] = "摆长是 1 m。"
        write(reply,data)
        check = ["check",self.path,reply,"--handoff",handoff]
        result = run(*check)
        self.assertEqual(result.returncode,0,result.stderr)
        review = json.loads(result.stdout)["review_sha256"]
        target = self.root/"revised.json"
        test = run("apply",self.path,reply,"--handoff",handoff,"--reviewed",review,"--out",target)
        self.assertEqual(test.returncode,0,test.stderr)
        self.assertEqual(read(target)["scenes"][0]["notes"],"private-teacher-marker")
        data["scenes"][0]["body"] = "摆长是 2 m。"
        write(reply,data)
        self.assertNotEqual(run(*check).returncode,0)


if __name__ == "__main__":
    unittest.main()
