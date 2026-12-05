import copy
import json
import unittest

from preflight_resource_pair import inspect_pair


class ResourcePairPreflightTest(unittest.TestCase):
    def test_actual_target_and_config_must_agree(self):
        sender = {"ROUTING_HARD_FAILURE_STREAM_ENABLED": "1", "ROUTING_PROTECTION_SOURCE": "talen", "ROUTING_OBSERVATION_V2_ENABLED": "1", "NODE_NAME": "node", "RESOURCE_CATALOG_NOTIFY_URL": "http://resource:3001", "PRIVATE_PASSWORD": "secret-marker"}
        receiver = {"ROUTING_HARD_FAILURE_DETECT_ENABLED": "1", "ROUTING_HARD_FAILURE_CONTRACT": "attempt-http-v1", "ROUTING_HARD_FAILURE_WINDOW_SECONDS": "1800", "ROUTING_HARD_FAILURE_LATENESS_SECONDS": "30", "ROUTING_PROTECTION_SOURCE": "talen", "ROUTING_OBSERVATION_V2_ENABLED": "1", "ROUTING_HARD_FAILURE_NODES": '["node"]'}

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

    def test_threshold_mode_checks_actual_contract_and_secret_without_output(self):
        sender = {"ROUTING_HARD_FAILURE_REPORT_MODE": "threshold", "NODE_NAME": "node", "ROUTING_PROTECTION_SOURCE": "talen", "ROUTING_OBSERVATION_V2_ENABLED": "1", "RESOURCE_CATALOG_NOTIFY_URL": "http://resource:3001", "METRIC_AUTHORIZATION": "private-threshold-fixture"}
        receiver = {"ROUTING_HARD_FAILURE_REPORT_MODE": "threshold", "ROUTING_HARD_FAILURE_ALERT_ENABLED": "1", "ROUTING_HARD_FAILURE_NODES": '["node"]', "ROUTING_PROTECTION_SOURCE": "talen", "ROUTING_OBSERVATION_V2_ENABLED": "1", "METRIC_AUTHORIZATION": "Bearer private-threshold-fixture"}

        def container(env):
            return {"State": {"Running": True}, "Config": {"Env": [key + "=" + value for key, value in env.items()], "Labels": {"org.opencontainers.image.revision": "a" * 40}}, "NetworkSettings": {"Networks": {"shared": {"Aliases": ["resource"]}}}}

        self.assertTrue(inspect_pair(container(sender), container(receiver))["ready"])
        self.assertNotIn("private-threshold-fixture", json.dumps(inspect_pair(container(sender), container(receiver))))
        delegated = dict(receiver, ROUTING_HARD_FAILURE_USE_GATEWAY_RULE="1", ROUTING_HARD_FAILURE_THRESHOLD="3")
        self.assertTrue(inspect_pair(container(sender), container(delegated))["ready"])
        default_sender = {k: v for k, v in sender.items() if not k.startswith("ROUTING_HARD_FAILURE_")}
        default_target = {k: v for k, v in receiver.items() if not k.startswith("ROUTING_HARD_FAILURE_") or k == "ROUTING_HARD_FAILURE_NODES"}
        self.assertTrue(inspect_pair(container(default_sender), container(default_target))["ready"])
        self.assertFalse(inspect_pair(container(default_sender), container(dict(default_target, ROUTING_HARD_FAILURE_DETECT_ENABLED="1")))["ready"])
        for key, value in (("ROUTING_HARD_FAILURE_ALERT_ENABLED", "true"), ("METRIC_AUTHORIZATION", "wrong"), ("ROUTING_HARD_FAILURE_THRESHOLD", "3"), ("ROUTING_HARD_FAILURE_REPORT_MODE", "off")):
            broken = dict(receiver)
            broken[key] = value
            if key == "ROUTING_HARD_FAILURE_THRESHOLD":
                broken["ROUTING_HARD_FAILURE_USE_GATEWAY_RULE"] = "0"
            self.assertFalse(inspect_pair(container(sender), container(broken))["ready"], key)


if __name__ == "__main__":
    unittest.main()
