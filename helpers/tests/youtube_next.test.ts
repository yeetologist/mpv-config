import { describe, expect, test } from 'bun:test';
import { required } from '../lib/required.ts';
import * as schema from '../lib/schema.ts';
import { startStreamProxyServer } from '../lib/stream_proxy';
import { parseNextResponse } from '../youtube_next';

describe('youtube_next parseNextResponse', () => {
    test('parses lockupViewModel, promotes autoplay to first, and filters Shorts/Mixes/self', () => {
        const mockData = {
            playerOverlays: {
                playerOverlayRenderer: {
                    autoplay: {
                        playerOverlayAutoplayRenderer: {
                            videoId: 'zlm1aajH6gY',
                            videoTitle: { simpleText: 'The Riemann Hypothesis, Explained' },
                            byline: { runs: [{ text: 'Quanta Magazine' }] },
                        },
                    },
                },
            },
            contents: {
                twoColumnWatchNextResults: {
                    secondaryResults: {
                        secondaryResults: {
                            results: [
                                {
                                    lockupViewModel: {
                                        contentId: 'rDvs8sgwJJ0',
                                        contentType: 'LOCKUP_CONTENT_TYPE_VIDEO',
                                        metadata: { lockupMetadataViewModel: { title: { content: 'Self Video' } } },
                                    },
                                },
                                {
                                    lockupViewModel: {
                                        contentId: 'abc12345678',
                                        contentType: 'LOCKUP_CONTENT_TYPE_PLAYLIST',
                                        metadata: { lockupMetadataViewModel: { title: { content: 'My Mix' } } },
                                    },
                                },
                                {
                                    lockupViewModel: {
                                        contentId: 'kXMGtFHSnDQ',
                                        contentType: 'LOCKUP_CONTENT_TYPE_VIDEO',
                                        metadata: {
                                            lockupMetadataViewModel: {
                                                title: { content: 'Riemann Is Proven.' },
                                                metadata: {
                                                    contentMetadataViewModel: {
                                                        metadataRows: [
                                                            {
                                                                metadataParts: [
                                                                    { text: { content: 'The Rest Is Science' } },
                                                                ],
                                                            },
                                                        ],
                                                    },
                                                },
                                            },
                                        },
                                        contentImage: {
                                            thumbnailViewModel: {
                                                overlays: [
                                                    {
                                                        thumbnailBottomOverlayViewModel: {
                                                            badges: [
                                                                {
                                                                    thumbnailBadgeViewModel: {
                                                                        text: '45:02',
                                                                        badgeStyle:
                                                                            'THUMBNAIL_OVERLAY_BADGE_STYLE_DEFAULT',
                                                                    },
                                                                },
                                                            ],
                                                        },
                                                    },
                                                ],
                                            },
                                        },
                                    },
                                },
                                {
                                    lockupViewModel: {
                                        contentId: 'short123456',
                                        contentType: 'LOCKUP_CONTENT_TYPE_VIDEO',
                                        metadata: { lockupMetadataViewModel: { title: { content: 'A Short' } } },
                                        contentImage: {
                                            thumbnailViewModel: {
                                                overlays: [
                                                    {
                                                        thumbnailBottomOverlayViewModel: {
                                                            badges: [
                                                                {
                                                                    thumbnailBadgeViewModel: {
                                                                        text: 'SHORTS',
                                                                        badgeStyle:
                                                                            'THUMBNAIL_OVERLAY_BADGE_STYLE_SHORTS',
                                                                    },
                                                                },
                                                            ],
                                                        },
                                                    },
                                                ],
                                            },
                                        },
                                    },
                                },
                                {
                                    lockupViewModel: {
                                        contentId: 'zlm1aajH6gY',
                                        contentType: 'LOCKUP_CONTENT_TYPE_VIDEO',
                                        metadata: {
                                            lockupMetadataViewModel: {
                                                title: { content: 'The Riemann Hypothesis, Explained' },
                                                metadata: {
                                                    contentMetadataViewModel: {
                                                        metadataRows: [
                                                            {
                                                                metadataParts: [
                                                                    { text: { content: 'Quanta Magazine' } },
                                                                ],
                                                            },
                                                        ],
                                                    },
                                                },
                                            },
                                        },
                                        contentImage: {
                                            thumbnailViewModel: {
                                                overlays: [
                                                    {
                                                        thumbnailBottomOverlayViewModel: {
                                                            badges: [{ thumbnailBadgeViewModel: { text: '16:24' } }],
                                                        },
                                                    },
                                                ],
                                            },
                                        },
                                    },
                                },
                                {
                                    compactVideoRenderer: {
                                        videoId: 'FMJrEzK1wz4',
                                        title: { simpleText: 'Numberphile Video' },
                                        longBylineText: { runs: [{ text: 'Numberphile' }] },
                                        lengthText: { simpleText: '18:46' },
                                    },
                                },
                            ],
                        },
                    },
                },
            },
        };

        const { autoplay, related } = parseNextResponse(mockData, 'rDvs8sgwJJ0');
        expect(autoplay).toEqual({
            id: 'zlm1aajH6gY',
            title: 'The Riemann Hypothesis, Explained',
            channel: 'Quanta Magazine',
            duration: '16:24',
            url: 'https://www.youtube.com/watch?v=zlm1aajH6gY',
        });
        expect(related.map((v) => v.id)).toEqual(['zlm1aajH6gY', 'kXMGtFHSnDQ', 'FMJrEzK1wz4']);
        expect(related[1]).toEqual({
            id: 'kXMGtFHSnDQ',
            title: 'Riemann Is Proven.',
            channel: 'The Rest Is Science',
            duration: '45:02',
            url: 'https://www.youtube.com/watch?v=kXMGtFHSnDQ',
        });
        expect(related[2]).toEqual({
            id: 'FMJrEzK1wz4',
            title: 'Numberphile Video',
            channel: 'Numberphile',
            duration: '18:46',
            url: 'https://www.youtube.com/watch?v=FMJrEzK1wz4',
        });
    });
});

describe('stream_proxy preloadBytes head-buffering', () => {
    test('serves head range from RAM and seamlessly streams tail', async () => {
        const payload = new Uint8Array(8192);
        for (let i = 0; i < payload.length; i++) payload[i] = i % 251;

        let upstreamGets = 0;
        const upstream = Bun.serve({
            hostname: '127.0.0.1',
            port: 0,
            fetch(req) {
                const range = req.headers.get('range');
                if (req.method === 'HEAD') {
                    return new Response(null, {
                        status: 200,
                        headers: {
                            'Content-Type': 'video/webm',
                            'Content-Length': String(payload.length),
                            'Accept-Ranges': 'bytes',
                        },
                    });
                }
                upstreamGets++;
                if (range) {
                    const m = /bytes=(\d+)-(\d*)/.exec(range);
                    if (m) {
                        const s = Number.parseInt(required(m[1]), 10);
                        const e = m[2] ? Math.min(Number.parseInt(m[2], 10), payload.length - 1) : payload.length - 1;
                        return new Response(payload.subarray(s, e + 1), {
                            status: 206,
                            headers: {
                                'Content-Type': 'video/webm',
                                'Content-Length': String(e - s + 1),
                                'Content-Range': `bytes ${s}-${e}/${payload.length}`,
                                'Accept-Ranges': 'bytes',
                            },
                        });
                    }
                }
                return new Response(payload, {
                    status: 200,
                    headers: {
                        'Content-Type': 'video/webm',
                        'Content-Length': String(payload.length),
                        'Accept-Ranges': 'bytes',
                    },
                });
            },
        });

        const proxy = startStreamProxyServer({
            port: 0,
            token: 'testtoken',
            allowLoopback: true,
            idleTimeoutMs: 0,
        });

        try {
            const regResp = await fetch(`http://127.0.0.1:${proxy.port}/register?token=testtoken`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    url: `http://127.0.0.1:${upstream.port}/video.webm`,
                    preloadBytes: 4096,
                }),
            });
            const reg = schema.read(
                await schema.response(regResp),
                schema.object({ success: schema.boolean, url: schema.text }),
            );
            expect(reg.success).toBe(true);

            const headResp = await fetch(reg.url, { headers: { Range: 'bytes=0-1023' } });
            expect(headResp.status).toBe(206);
            const headBytes = new Uint8Array(await headResp.arrayBuffer());
            expect(headBytes).toEqual(payload.subarray(0, 1024));

            const getsAfterHead = upstreamGets;
            const headResp2 = await fetch(reg.url, { headers: { Range: 'bytes=1024-4095' } });
            expect(headResp2.status).toBe(206);
            const headBytes2 = new Uint8Array(await headResp2.arrayBuffer());
            expect(headBytes2).toEqual(payload.subarray(1024, 4096));
            expect(upstreamGets).toBe(getsAfterHead);

            const fullResp = await fetch(reg.url);
            expect(fullResp.status).toBe(200);
            const fullBytes = new Uint8Array(await fullResp.arrayBuffer());
            expect(fullBytes).toEqual(payload);
        } finally {
            proxy.stop();
            upstream.stop(true);
        }
    });
});
