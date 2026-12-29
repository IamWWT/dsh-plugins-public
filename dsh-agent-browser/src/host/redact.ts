
export const SENSITIVE_KEY = /(token|secret|pass(word|wd)?|key|sig(nature)?|auth|credential|session|sid|otp|code|ticket|nonce|verifier|assertion|jwt|((session|auth|access|refresh|api|ticket|nonce)[_-]?id))$/i

export const REDACTED = '***'

export function redactPairs(text: string): string {
  if (text === '') return text
  return text.split('&').map(part => {
    const eq = part.indexOf('=')
    if (eq <= 0) return part
    const key = part.slice(0, eq)
    return SENSITIVE_KEY.test(key) ? `${key}=${REDACTED}` : part
  }).join('&')
}

export function redactUrl(raw: string): string {
  if (typeof raw !== 'string' || raw === '') return raw
  let result = raw.replace(/(\/\/)[^/?#@]*@/, `$1${REDACTED}@`)
  const hashIndex = result.indexOf('#')
  const fragment = hashIndex === -1 ? '' : result.slice(hashIndex + 1)
  if (hashIndex !== -1) result = result.slice(0, hashIndex)
  const queryIndex = result.indexOf('?')
  if (queryIndex !== -1) {
    result = `${result.slice(0, queryIndex)}?${redactPairs(result.slice(queryIndex + 1))}`
  }
  if (fragment !== '') result = `${result}#${redactPairs(fragment)}`
  return result
}
