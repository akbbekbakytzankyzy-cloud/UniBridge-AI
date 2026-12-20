// Vite's postbuild generates the ZIP next to the site, including for private deployments.
export const extensionDownload = import.meta.env.DEV
  ? "https://github.com/akbbekbakytzankyzy-cloud/UniBridge-AI/releases/latest/download/UniBridgeAI-Form-Assistant.zip"
  : "/downloads/UniBridgeAI-Form-Assistant.zip";
