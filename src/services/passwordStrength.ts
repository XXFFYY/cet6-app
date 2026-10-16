export const PASSWORD_RULE_MESSAGE = '密码长度需为 8–24 位，且至少包含数字、大写字母、小写字母、特殊符号中的 2 种'

export function validatePasswordStrength(password: string): { valid: boolean; message: string } {
  const length = Array.from(password).length
  const kinds = [/[0-9]/, /[a-z]/, /[A-Z]/, /[^a-zA-Z0-9]/].filter(pattern => pattern.test(password)).length
  const valid = length >= 8 && length <= 24 && kinds >= 2
  return { valid, message: valid ? '密码强度符合要求' : PASSWORD_RULE_MESSAGE }
}
