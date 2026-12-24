import { createClient } from 'redis'

export const redis = createClient({ url: process.env.REDIS_URL })

// Without a listener a dropped connection is an unhandled 'error' event and kills the process;
// with one the client reconnects by itself.
redis.on('error', (err) => console.error('Redis error:', err))

redis.connect().catch((err) => console.error('Redis connect failed:', err))
