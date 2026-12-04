import { createHash } from "node:crypto";
import { DefaultResourceLoader, SettingsManager, type ExtensionAPI, type ResourceLoader } from "@earendil-works/pi-coding-agent";
import type { ContextFile, RunSnapshot } from "@forgepilot/engine-protocol";

// The 0A.4 locked combination: pi sees only caller-supplied rules and explicit platform extensions, and reads no resources from the repo/ancestor/user directories.
// cwd and agentDir are both the empty scratchDir; the built-in tools' cwd is set by createAgentSession({cwd}) and is unrelated to this.
export async function createRestrictedResourceLoader(opts: {
  scratchDir: string;
  contextFiles: ContextFile[];
  extensionFactories: ((pi: ExtensionAPI) => void)[];
}): Promise<{ loader: ResourceLoader; settingsManager: SettingsManager; loadedContextFiles(): RunSnapshot["contextFiles"] }> {
  const label = (f: ContextFile) => `/${f.repo}/${f.path}`;
  const labels = opts.contextFiles.map(label);
  const dup = labels.find((l, i) => labels.indexOf(l) !== i);
  if (dup) throw new Error(`duplicate context file label: ${dup}`);
  // The session must use this same instance: createAgentSession only reads the settingsManager it is given, and without one falls back to the default projectTrusted=true
  const settingsManager = SettingsManager.inMemory({ cacheWarming: "off" }, { projectTrusted: false });
  const loader = new DefaultResourceLoader({
    cwd: opts.scratchDir,
    agentDir: opts.scratchDir,
    settingsManager,
    // noContextFiles and projectTrusted:false/resolveProjectTrust are defense in depth: agentsFilesOverride already replaces discovery results, and reload's resolveProjectTrust already forces untrusted
    noExtensions: true, noSkills: true, noPromptTemplates: true, noThemes: true, noContextFiles: true,
    systemPrompt: "", // only a non-nullish value skips SYSTEM.md discovery (the agentDir level needs no trust)
    appendSystemPrompt: [], // likewise, skips APPEND_SYSTEM.md discovery
    agentsFilesOverride: () => ({ agentsFiles: opts.contextFiles.map((f) => ({ path: label(f), content: f.content })) }),
    extensionFactories: opts.extensionFactories,
  });
  await loader.reload({ resolveProjectTrust: async () => false });

  return {
    loader,
    settingsManager,
    // Read back the rules pi actually holds; throw if one does not map back to an input file rather than fabricating an entry
    loadedContextFiles: () =>
      loader.getAgentsFiles().agentsFiles.map(({ path, content }) => {
        const src = opts.contextFiles.find((f) => label(f) === path);
        if (!src) throw new Error(`pi holds a context file not supplied by the caller: ${path}`);
        return { repo: src.repo, path: src.path, sourceCommit: src.sourceCommit, sha256: createHash("sha256").update(content).digest("hex") };
      }),
  };
}
