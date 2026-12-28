import { createHash } from 'node:crypto';
import { redisClient } from './redisService.js';

// Keep a small set of recently issued codes valid when email delivery is delayed.
// Each code retains its own expiry. The script also bounds the set during concurrent sends.
const storeCode = `
local now = tonumber(ARGV[1])
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', now)
redis.call('ZADD', KEYS[1], ARGV[2], ARGV[3])
local count = redis.call('ZCARD', KEYS[1])
if count > 3 then redis.call('ZREMRANGEBYRANK', KEYS[1], 0, count - 4) end
redis.call('EXPIRE', KEYS[1], ARGV[4])
return 1
`;

const keyFor = (email: string) => `applicant_otp_codes:${email}`;

export async function storeApplicantOtp(email: string, hash: string, seconds: number) {
    const now = Date.now();
    await redisClient.eval(storeCode, {
        keys: [keyFor(email)],
        arguments: [String(now), String(now + seconds * 1000), hash, String(seconds)],
    });
}

export async function hasApplicantOtp(email: string, code: string): Promise<'valid' | 'incorrect' | 'expired'> {
    const key = keyFor(email);
    const hash = createHash('sha256').update(code).digest('hex');
    const expiry = await redisClient.zScore(key, hash);
    if (expiry !== null && expiry > Date.now()) return 'valid';
    // Accept a code issued by the previous version during a rolling deployment.
    const legacy = await redisClient.get(`pending_otp:${email}`);
    if (legacy === hash) return 'valid';
    const latest = await redisClient.zRangeWithScores(key, -1, -1);
    return legacy || latest.some(item => item.score > Date.now()) ? 'incorrect' : 'expired';
}

export async function clearApplicantOtp(email: string) {
    await redisClient.del([keyFor(email), `pending_otp:${email}`]);
}
