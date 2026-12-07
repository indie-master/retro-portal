import importlib.util
import os
from pathlib import Path
import stat
import tempfile
import unittest
from unittest.mock import patch


SCRIPT = Path(__file__).resolve().parents[1] / "scripts/repair-runtime-permissions.py"
SPEC = importlib.util.spec_from_file_location("repair_runtime_permissions", SCRIPT)
repair = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(repair)


class RuntimePermissions(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.owner = (12345, 12346) if os.getuid() == 0 else (os.getuid(), os.getgid())
        root = patch.object(repair, "ROOT", self.root)
        compose_ids = patch.object(repair, "compose_ids", return_value=self.owner)
        for override in (root, compose_ids):
            override.start()
            self.addCleanup(override.stop)
        for name in ("catalog/games.json", "catalog/presets/curated-classics.json", "nginx.conf"):
            self.write(name, "{}")

    def write(self, name, data):
        file = self.root / name
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_text(data)
        file.chmod(0o600)
        return file

    def test_existing_state_and_media_are_preserved(self):
        token = self.write("catalog/admin-token", "existing token content\n")
        token.chmod(0o644)
        catalog = self.write("catalog/runtime-games.json", '{"games":[]}')
        rom = self.write("games/roms/megadrive/nested/demo.gen", "test fixture")
        rom.parent.chmod(0o700)
        page = self.write("public/index.html", "<title>Retro Portal</title>")

        for _ in range(2):
            repair.main()
            for file in (token, catalog, rom, rom.parent):
                info = file.stat()
                self.assertEqual((info.st_uid, info.st_gid), self.owner)
            self.assertEqual(stat.S_IMODE(token.stat().st_mode), 0o600)
            self.assertEqual(stat.S_IMODE(catalog.stat().st_mode), 0o600)
            self.assertTrue(rom.stat().st_mode & stat.S_IROTH)
            self.assertTrue(rom.parent.stat().st_mode & stat.S_IXOTH)
            self.assertTrue(page.stat().st_mode & stat.S_IROTH)
            self.assertEqual(rom.read_text(), "test fixture")
            self.assertEqual(token.read_text(), "existing token content\n")
            self.assertEqual(catalog.read_text(), '{"games":[]}')

    def test_clean_install_leaves_token_generation_to_backend(self):
        repair.main()
        for name in ("games/roms", "games/bios", "public/covers/library", "catalog"):
            info = (self.root / name).stat()
            self.assertEqual((info.st_uid, info.st_gid), self.owner)
        self.assertFalse((self.root / "catalog/admin-token").exists())

    def test_private_state_symlink_is_rejected(self):
        target = self.write("outside.txt", "keep")
        (self.root / "catalog/admin-token").symlink_to(target)
        with self.assertRaisesRegex(ValueError, "must be a regular file"):
            repair.main()
        self.assertEqual(target.read_text(), "keep")


if __name__ == "__main__":
    unittest.main()
