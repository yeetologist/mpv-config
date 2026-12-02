import { describe, expect, test } from 'bun:test';
import { getPluginSpec, matchesOfflineSpec } from '../lib/spec_loader.ts';

describe('parity_w2: wave 2 upstream re-check', () => {
    test('VidozaNet: isOffline markers cite the current JD source (revision 54214)', () => {
        const spec = getPluginSpec('hoster', 'VidozaNet');
        expect(spec._jd).toBe('hoster/VidozaNet.java:126-138');
        const conversionStage = '<div>Conversion stage :</div><title>Watch </title>';
        expect(matchesOfflineSpec(conversionStage, spec.offlineRegexes)).toBe(true);
        // JD needs both halves of the AND: conversion stage alone is not offline.
        expect(matchesOfflineSpec('<div>Conversion stage :</div>', spec.offlineRegexes)).toBe(false);
        expect(matchesOfflineSpec('<a href="/embed-.html">open</a>', spec.offlineRegexes)).toBe(true);
        expect(matchesOfflineSpec('<div>Reason for deletion: copyright</div>', spec.offlineRegexes)).toBe(true);
        const online = '<video><source src="https://cdn.vidoza.net/720.mp4"></video>';
        expect(matchesOfflineSpec(online, spec.offlineRegexes)).toBe(false);
    });
});
