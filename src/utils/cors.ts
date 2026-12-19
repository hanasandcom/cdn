export const trustedCorsOrigins = (process.env.CDN_CORS_ORIGINS || 'https://hanasand.com,https://www.hanasand.com')
    .split(',').map(origin => origin.trim()).filter(Boolean)
    .concat(process.env.NODE_ENV === 'production' ? [] : ['http://localhost:3000'])

export const corsOptions = {
    origin: trustedCorsOrigins,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS', 'HEAD'],
    allowedHeaders: [
        'Authorization', 'id', 'DPoP', 'Content-Type',
        'X-Device-Proof-Url', 'X-Device-Proof-Method', 'X-Device-Public-Jwk',
        'X-CDN-Upload-Key', 'X-CDN-Upload-Count',
    ],
    credentials: true,
}
