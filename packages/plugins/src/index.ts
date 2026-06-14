/**
 * @verakis/plugins
 *
 * Purpose: thin plugin loading layer over core's PluginRegistry.
 * Responsibilities: batch registration with per-plugin failure isolation,
 * and standalone manifest validation usable before registration.
 * Dependencies: @verakis/core only.
 * Extension points: any AnyPlugin implementation can be packaged into a
 * PluginModule and loaded without modifying core business logic.
 */

import type { AnyPlugin, PluginManifest, PluginRegistry } from "@verakis/core";

/** A distributable unit of plugins (e.g. one npm package exporting several connectors). */
export interface PluginModule {
  plugins: AnyPlugin[];
}

export interface LoadReport {
  loaded: string[];
  failed: { id: string; error: string }[];
}

const SEMVER = /^\d+\.\d+\.\d+(-[\w.]+)?$/;

const KNOWN_KINDS = new Set(["connector", "agent", "signal", "workflow", "ai-provider", "notification"]);

/**
 * Registers every plugin from every module into the registry.
 *
 * Failure isolation: a plugin that throws during validation or registration
 * is recorded in `failed` and never prevents the remaining plugins from
 * loading. No silent failures — every problem is reported by id.
 */
export function loadPlugins(registry: PluginRegistry, modules: PluginModule[]): LoadReport {
  const loaded: string[] = [];
  const failed: { id: string; error: string }[] = [];

  for (const module of modules) {
    for (const plugin of module?.plugins ?? []) {
      const id = plugin?.manifest?.id ?? "<missing id>";
      try {
        const problems = validateManifest(plugin.manifest);
        if (problems.length > 0) {
          throw new Error(problems.join("; "));
        }
        registry.registerPlugin(plugin);
        loaded.push(id);
      } catch (err) {
        failed.push({ id, error: err instanceof Error ? err.message : String(err) });
      }
    }
  }

  return { loaded, failed };
}

/**
 * Validates a plugin manifest against plugin-spec.md requirements.
 * Returns a list of human-readable problems; an empty list means valid.
 */
export function validateManifest(manifest: PluginManifest): string[] {
  const problems: string[] = [];

  if (!manifest) {
    return ["manifest is missing"];
  }
  if (!manifest.id || manifest.id.trim() === "") {
    problems.push("manifest.id is required");
  }
  if (!manifest.name || manifest.name.trim() === "") {
    problems.push("manifest.name is required");
  }
  if (!manifest.author || manifest.author.trim() === "") {
    problems.push("manifest.author is required");
  }
  if (!manifest.version || !SEMVER.test(manifest.version)) {
    problems.push(`manifest.version must be semver (MAJOR.MINOR.PATCH), got "${manifest.version ?? ""}"`);
  }
  if (!Array.isArray(manifest.capabilities) || manifest.capabilities.length === 0) {
    problems.push("manifest.capabilities must list at least one capability");
  }
  if (!KNOWN_KINDS.has(manifest.kind)) {
    problems.push(`manifest.kind "${manifest.kind}" is not a known plugin kind`);
  }

  return problems;
}
