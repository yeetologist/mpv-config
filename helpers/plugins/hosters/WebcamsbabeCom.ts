import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import { resolveEmbedFirst } from '../kvs_embed.ts';

export const SEXCAMS_EMBED_RE = /<iframe[^>]*(https?:\/\/(?:www\.)?sexcams-24\.com\/embed\/\d+)/;

export function resolve(ctx: PluginContext): Promise<HosterResult> {
    return resolveEmbedFirst(ctx, SEXCAMS_EMBED_RE);
}
