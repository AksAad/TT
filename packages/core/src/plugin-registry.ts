/**
 * Capability-based plugin registry (plugin-spec.md: Plugin Registration).
 * Plugins self-register; core business logic discovers them by kind or
 * capability and never references concrete implementations.
 */

import type {
  AgentPlugin,
  AIProvider,
  ConnectorPlugin,
  NotificationProvider,
  PluginKind,
  PluginManifest,
  SignalProvider,
  WorkflowProvider,
} from "./interfaces";

export type AnyPlugin =
  | ConnectorPlugin
  | AgentPlugin
  | SignalProvider
  | WorkflowProvider
  | AIProvider
  | NotificationProvider;

const SEMVER = /^\d+\.\d+\.\d+(-[\w.]+)?$/;

export class PluginRegistry {
  private plugins = new Map<string, { manifest: PluginManifest; plugin: AnyPlugin }>();

  registerPlugin(plugin: AnyPlugin): void {
    const m = plugin.manifest;
    if (!m?.id) throw new Error("Plugin manifest requires an id");
    if (!SEMVER.test(m.version)) throw new Error(`Plugin ${m.id}: version must be semver, got "${m.version}"`);
    if (this.plugins.has(m.id)) throw new Error(`Plugin already registered: ${m.id}`);
    for (const dep of m.dependencies ?? []) {
      if (!this.plugins.has(dep)) throw new Error(`Plugin ${m.id}: missing dependency "${dep}"`);
    }
    this.plugins.set(m.id, { manifest: m, plugin });
  }

  get<T extends AnyPlugin>(id: string): T | undefined {
    return this.plugins.get(id)?.plugin as T | undefined;
  }

  byKind<T extends AnyPlugin>(kind: PluginKind): T[] {
    return [...this.plugins.values()].filter((p) => p.manifest.kind === kind).map((p) => p.plugin as T);
  }

  byCapability<T extends AnyPlugin>(capability: string): T[] {
    return [...this.plugins.values()]
      .filter((p) => p.manifest.capabilities.includes(capability))
      .map((p) => p.plugin as T);
  }

  manifests(): PluginManifest[] {
    return [...this.plugins.values()].map((p) => p.manifest);
  }
}
