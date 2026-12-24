import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from scripts.refresh_game_data import refresh


class RefreshTests(unittest.TestCase):
    def test_dispatch_only_writes_to_selected_checkout(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            entry = root / "src/hoyodata/cli.py"
            entry.parent.mkdir(parents=True)
            entry.touch()
            site = root / "test site"
            for target, command, options in (
                ("released", "genshintools", ["--website-root", str(site), "--pull"]),
                ("energy", "genshin-energy", ["--website-root", str(site)]),
                ("preview", "genshin-preview", ["--website-root", str(site)]),
                ("details", "genshin-details", ["--website-root", str(site)]),
                ("gcsim", "genshin-gcsim", ["--pull"]),
            ):
                with self.subTest(target=target), patch("subprocess.run") as run:
                    run.return_value.returncode = 11
                    self.assertEqual(refresh(site, root, target=target), 11)
                    self.assertEqual(
                        run.call_args.args[0], ["uv", "run", "hoyodata", command, *options]
                    )
                    self.assertEqual(run.call_args.kwargs["cwd"], root)
                    refresh(site, root, target=target, cached_sources=True)
                    self.assertNotIn("--pull", run.call_args.args[0])
                    self.assertEqual("--cached-sources" in run.call_args.args[0], target != "gcsim")
            self.assertFalse(site.exists())
