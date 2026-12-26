import importlib.util
import pathlib
import tempfile
import unittest

spec = importlib.util.spec_from_file_location("manifest", pathlib.Path(__file__).resolve().parents[1] / "scripts/rp02-backup-manifest.py")
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class ManifestTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = pathlib.Path(self.temp.name)
        for directory in module.ROOTS[1:]:
            (self.root / directory).mkdir(parents=True)
        (self.root / ".env").write_text("synthetic-secret")

    def test_bytes_modes_and_empty_directories(self):
        initial = module.manifest(self.root)
        self.assertEqual(initial, module.manifest(self.root))
        (self.root / "games" / "empty").mkdir()
        self.assertNotEqual(initial, module.manifest(self.root))
        p = self.root / "games" / "nested.bin"
        p.write_bytes(b"a")
        old = module.manifest(self.root)
        p.write_bytes(b"b")
        self.assertNotEqual(old, module.manifest(self.root))
        old = module.manifest(self.root)
        p.chmod(0o600 if p.stat().st_mode & 0o077 else 0o644)
        self.assertNotEqual(old, module.manifest(self.root))

    def test_symlink_refused(self):
        (self.root / "games" / "link").symlink_to(self.root / ".env")
        with self.assertRaises(ValueError):
            module.manifest(self.root)

    def test_missing_root_refused(self):
        (self.root / ".env").unlink()
        with self.assertRaises(FileNotFoundError):
            module.manifest(self.root)


if __name__ == "__main__":
    unittest.main()
