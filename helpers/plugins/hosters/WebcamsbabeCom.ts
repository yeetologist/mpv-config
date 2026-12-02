/**
 * WebcamsbabeCom resolver (webcamsbabe.com, privaterecords.life, sexcams-24.com, ...). Port of JDownloader's getDllink():
 * a sexcams-24.com /embed/<id> iframe on the page is the player and is resolved instead of the page
 * (JD-SYNC hoster/WebcamsbabeCom.java:87-101).
 */
import type { HosterResult, PluginContext } from '../../lib/plugin_types.ts';
import { resolveEmbedFirst } from '../kvs_embed.ts';

export const SEXCAMS_EMBED_RE = /<iframe[^>]*(https?:\/\/(?:www\.)?sexcams-24\.com\/embed\/\d+)/;

export function resolve(ctx: PluginContext): Promise<HosterResult> {
    return resolveEmbedFirst(ctx, SEXCAMS_EMBED_RE);
}
