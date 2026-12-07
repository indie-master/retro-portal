import json
from pathlib import Path
import subprocess
import sys
import unittest


SCRIPT = Path(__file__).resolve().parents[1] / "scripts/nginx_inspect.py"


class NginxInspect(unittest.TestCase):
    def test_http_and_stream_listeners_are_distinguished(self):
        config = """# configuration file /etc/nginx/nginx.conf:
        http { server { listen 80; server_name arcade.example.test; } }
        stream { server { listen [::]:443; ssl_preread on; proxy_pass origin; } }
        """
        result = subprocess.run(
            [sys.executable, SCRIPT], input=config, text=True, capture_output=True, check=True
        )
        parsed = json.loads(result.stdout)
        self.assertTrue(parsed["http_80"])
        self.assertTrue(parsed["stream_443_ssl_preread"])
        self.assertFalse(parsed["http_443"])
        self.assertEqual(parsed["servers"][0]["server_name"], ["arcade.example.test"])


if __name__ == "__main__":
    unittest.main()
