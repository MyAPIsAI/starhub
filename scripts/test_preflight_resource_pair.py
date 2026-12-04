import copy
import json
import unittest

from preflight_resource_pair import inspect_pair


class ResourcePairPreflightTest(unittest.TestCase):
    def test_actual_target_and_config_must_agree(self):
        sender = {"ROUTING_HARD_FAILURE_STREAM_ENABLED": "1", "ROUTING_PROTECTION_SOURCE": "talen", "ROUTING_OBSERVATION_V2_ENABLED": "1", "NODE_NAME": "node", "RESOURCE_CATALOG_NOTIFY_URL": "http://resource:3001", "PRIVATE_PASSWORD": "secret-marker"}
        receiver = {"ROUTING_HARD_FAILURE_DETECT_ENABLED": "1", "ROUTING_HARD_FAILURE_CONTRACT": "attempt-http-v1", "ROUTING_HARD_FAILURE_WINDOW_SECONDS": "1800", "ROUTING_PROTECTION_SOURCE": "talen", "ROUTING_OBSERVATION_V2_ENABLED": "1", "ROUTING_HARD_FAILURE_NODES": '["node"]'}

        def container(env):
            return {"State": {"Running": True}, "Config": {"Env": [key + "=" + value for key, value in env.items()], "Labels": {"org.opencontainers.image.revision": "a" * 40}}, "NetworkSettings": {"Networks": {"shared": {"Aliases": ["resource"]}}}}

        gateway, target = container(sender), container(receiver)
        self.assertTrue(inspect_pair(gateway, target)["ready"])
        self.assertNotIn("secret-marker", json.dumps(inspect_pair(gateway, target)))
        for key, value in (("ROUTING_HARD_FAILURE_DETECT_ENABLED", "0"), ("ROUTING_HARD_FAILURE_NODES", '["other"]'), ("ROUTING_HARD_FAILURE_CONTRACT", "")):
            broken = copy.deepcopy(receiver)
            broken[key] = value
            self.assertFalse(inspect_pair(gateway, container(broken))["ready"])
        target["NetworkSettings"]["Networks"]["shared"]["Aliases"] = ["resource-dev"]
        self.assertFalse(inspect_pair(gateway, target)["ready"])


if __name__ == "__main__":
    unittest.main()
