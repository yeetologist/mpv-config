import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import { kvsVideoFileResolve } from '../kvs_shared.ts';

export function resolve(ctx: PluginContext): Promise<HosterResult> {
    return kvsVideoFileResolve(ctx);
}
