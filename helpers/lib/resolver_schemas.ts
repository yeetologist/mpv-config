import * as schema from './schema.ts';
export const adResponse = schema.object({
    status: schema.optional(schema.text),
    data: schema.optional(
        schema.object({
            link: schema.optional(schema.text),
            filename: schema.optional(schema.text),
            filesize: schema.optional(schema.number),
            id: schema.optional(schema.text),
            delayed: schema.optional(schema.union([schema.text, schema.number])),
            status: schema.optional(schema.number),
            streams: schema.optional(
                schema.array(
                    schema.object({ id: schema.optional(schema.text), qualityRank: schema.optional(schema.number) }),
                ),
            ),
        }),
    ),
    error: schema.optional(
        schema.object({ code: schema.optional(schema.text), message: schema.optional(schema.text) }),
    ),
});
export const adHosts = schema.object({
    status: schema.optional(schema.text),
    data: schema.optional(
        schema.object({
            hosts: schema.optional(
                schema.dictionary(
                    schema.object({
                        domain: schema.optional(schema.text),
                        domains: schema.optional(schema.array(schema.text)),
                        status: schema.optional(schema.boolean),
                    }),
                ),
            ),
            streams: schema.optional(
                schema.dictionary(
                    schema.object({
                        domain: schema.optional(schema.text),
                        domains: schema.optional(schema.array(schema.text)),
                        status: schema.optional(schema.boolean),
                    }),
                ),
            ),
        }),
    ),
    error: schema.optional(
        schema.object({ code: schema.optional(schema.text), message: schema.optional(schema.text) }),
    ),
});
export const ppvStreams = schema.object({
    streams: schema.optional(
        schema.array(
            schema.object({
                streams: schema.optional(
                    schema.array(
                        schema.object({
                            id: schema.optional(schema.union([schema.text, schema.number])),
                            name: schema.optional(schema.text),
                            uri_name: schema.optional(schema.text),
                            iframe: schema.optional(schema.text),
                            substreams: schema.optional(
                                schema.array(
                                    schema.object({
                                        id: schema.optional(schema.union([schema.text, schema.number])),
                                        name: schema.optional(schema.text),
                                        uri_name: schema.optional(schema.text),
                                        iframe: schema.optional(schema.text),
                                    }),
                                ),
                            ),
                        }),
                    ),
                ),
            }),
        ),
    ),
});
export const ticketConfig = schema.object({ ticketUrl: schema.optional(schema.text) });
export const streamTicket = schema.object({
    item: schema.optional(
        schema.object({
            name: schema.optional(schema.text),
            streams: schema.optional(schema.array(schema.object({ url: schema.optional(schema.text) }))),
        }),
    ),
});
export const pixeldrainList = schema.object({
    title: schema.optional(schema.text),
    files: schema.optional(
        schema.array(
            schema.object({
                id: schema.optional(schema.text),
                name: schema.optional(schema.text),
                size: schema.optional(schema.number),
            }),
        ),
    ),
});
export const pixeldrainTree = schema.object({
    children: schema.optional(
        schema.array(
            schema.object({
                type: schema.optional(schema.text),
                path: schema.optional(schema.text),
                name: schema.optional(schema.text),
                file_size: schema.optional(schema.number),
            }),
        ),
    ),
    path: schema.optional(
        schema.array(
            schema.object({
                type: schema.optional(schema.text),
                path: schema.optional(schema.text),
                name: schema.optional(schema.text),
                file_size: schema.optional(schema.number),
            }),
        ),
    ),
});
export const gofileAccount = schema.object({
    data: schema.optional(schema.object({ token: schema.optional(schema.text) })),
});
export const gofileFolder = schema.object({
    status: schema.optional(schema.text),
    data: schema.optional(
        schema.object({
            canAccess: schema.optional(schema.boolean),
            type: schema.optional(schema.text),
            name: schema.optional(schema.text),
            link: schema.optional(schema.text),
            directLink: schema.optional(schema.text),
            size: schema.optional(schema.number),
            children: schema.optional(
                schema.dictionary(
                    schema.object({
                        id: schema.optional(schema.text),
                        code: schema.optional(schema.text),
                        type: schema.optional(schema.text),
                        name: schema.optional(schema.text),
                        link: schema.optional(schema.text),
                        directLink: schema.optional(schema.text),
                        size: schema.optional(schema.number),
                    }),
                ),
            ),
        }),
    ),
});
export const albumFiles = schema.array(
    schema.object({
        slug: schema.optional(schema.text),
        original: schema.optional(schema.text),
        name: schema.optional(schema.text),
        size: schema.optional(schema.number),
    }),
);
export const megaMetadata = schema.object({ n: schema.optional(schema.text) });
export const megaTree = schema.object({
    f: schema.optional(
        schema.array(
            schema.object({
                h: schema.optional(schema.text),
                p: schema.optional(schema.text),
                t: schema.optional(schema.number),
                k: schema.optional(schema.text),
                a: schema.optional(schema.text),
                s: schema.optional(schema.number),
            }),
        ),
    ),
});
export const cyberfilePage = schema.object({
    page_title: schema.optional(schema.text),
    html: schema.optional(schema.text),
});
export const saintAlbum = schema.array(
    schema.object({
        id: schema.optional(schema.text),
        name: schema.optional(schema.text),
        size: schema.optional(schema.number),
    }),
);
export const magnetStatus = schema.object({
    status: schema.optional(schema.text),
    error: schema.optional(schema.object({ message: schema.optional(schema.text) })),
    data: schema.optional(
        schema.object({
            magnets: schema.optional(
                schema.object({
                    filename: schema.optional(schema.text),
                    statusCode: schema.optional(schema.number),
                    status: schema.optional(schema.text),
                    files: schema.optional(schema.unknown),
                }),
            ),
        }),
    ),
});
export const magnetEntry = schema.object({
    l: schema.optional(schema.text),
    n: schema.optional(schema.text),
    s: schema.optional(schema.number),
    e: schema.optional(schema.unknown),
});
export const bunkrTicket = schema.object({ token: schema.optional(schema.text), ex: schema.optional(schema.text) });
export const bunkrMedia = schema.object({
    mediafiles: schema.optional(schema.text),
    path: schema.optional(schema.text),
});
export const bunkrCredentials = schema.object({ token: schema.text, ex: schema.text });
export const cyberfileContent = schema.object({
    html: schema.optional(schema.text),
    page_title: schema.optional(schema.text),
});
export const doodPayload = schema.object({
    ttl: schema.optional(schema.object({ crp: schema.optional(schema.text), crs: schema.optional(schema.text) })),
    siz: schema.optional(schema.object({ crp: schema.optional(schema.text), crs: schema.optional(schema.text) })),
});
export const filesterResponse = schema.object({
    success: schema.optional(schema.boolean),
    server: schema.optional(schema.text),
    file: schema.optional(schema.text),
    token: schema.optional(schema.text),
    name: schema.optional(schema.text),
    error: schema.optional(schema.text),
    message: schema.optional(schema.text),
});
export const gofileContent = schema.object({
    status: schema.optional(schema.text),
    data: schema.optional(
        schema.object({
            passwordStatus: schema.optional(schema.text),
            canAccess: schema.optional(schema.boolean),
            type: schema.optional(schema.text),
            name: schema.optional(schema.text),
            link: schema.optional(schema.text),
            directLink: schema.optional(schema.text),
            children: schema.optional(
                schema.dictionary(
                    schema.object({
                        id: schema.optional(schema.text),
                        type: schema.optional(schema.text),
                        name: schema.optional(schema.text),
                        link: schema.optional(schema.text),
                        directLink: schema.optional(schema.text),
                    }),
                ),
            ),
        }),
    ),
});
export const signResponse = schema.object({
    success: schema.optional(schema.boolean),
    url: schema.optional(schema.text),
    filename: schema.optional(schema.text),
    original_filename: schema.optional(schema.text),
});
export const cyberdropInfo = schema.object({
    auth_url: schema.optional(schema.text),
    name: schema.optional(schema.text),
    size: schema.optional(schema.number),
});
export const cyberdropAuth = schema.object({ url: schema.optional(schema.text) });
