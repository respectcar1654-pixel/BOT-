import { redis } from './redis'

// A client's unfinished application form. One per person, expires after an hour.

export type LeadType = 'zayavka' | 'car' | 'similar' | 'ssha' | 'moto' | 'prodazh' | 'vykup'
export type LeadStep = 'name' | 'phone' | 'budget' | 'wishes' | 'confirm'

export interface LeadSession {
  type: LeadType
  step: LeadStep
  name?: string
  phone?: string
  budget?: string
  wishes?: string
  carId?: number
  carTitle?: string
}

const TTL = 3600
const key = (userId: number) => `session:${userId}`
const STEPS: readonly string[] = ['name', 'phone', 'budget', 'wishes', 'confirm']

function parse(raw: string | null): LeadSession | null {
  if (!raw) return null
  try {
    const s = JSON.parse(raw) as LeadSession
    // The previous version's name of this step: forms open during the deploy can be finished.
    if ((s.step as string) === 'details') s.step = 'wishes'
    return STEPS.includes(s.step) ? s : null
  } catch { return null }
}

export const getSession = async (userId: number) => parse(await redis.get(key(userId)))
export const setSession = (userId: number, s: LeadSession) => redis.set(key(userId), JSON.stringify(s), { EX: TTL })
/** Reads and removes in one step: two quick presses of "send" can't both get it. */
export const takeSession = async (userId: number) => parse(await redis.getDel(key(userId)))
