import { runAutomatic } from "../src/ai-client.js";

// Test double for the model client: the same automatic provider choice as the
// real client, with `json` replaced by a mock, so tests check what the server sends.
export function autoAi({ cloudConfigured = false, localModels = async () => [], json }) {
  return {
    cloudConfigured,
    localModels,
    json,
    jsonAuto: (options) => runAutomatic(json, { ...options, cloudAvailable: cloudConfigured }),
  };
}
