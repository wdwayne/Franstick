// A compact built-in deny-list (AUTH-08). For production consider adding the Have I Been Pwned
// k-anonymity range API behind this same function; the interface will not change.
const COMMON = `password password1 password12 password123 password1234 passw0rd p@ssword p@ssw0rd 12345678 123456789 1234567890 12345678910
qwertyui qwerty123 qwertyuiop qwerty12 1q2w3e4r 1qaz2wsx 1q2w3e4r5t zaq12wsx abc12345 abcd1234 abcdefgh abcdefg1 iloveyou iloveyou1
letmein1 letmein123 welcome1 welcome123 admin123 administrator changeme changeme1 monkey123 dragon123 master123 accentshine football
football1 baseball1 superman1 batman123 trustno1 starwars1 princess1 whatever1 shadow123 michael1 jennifer1 jordan23 charlie1
00000000 11111111 12121212 11223344 87654321 99999999 asdfghjk asdf1234 asdfasdf zxcvbnm1 zxcvbnm123 mypassword mypassword1 secret123
jamaica1 jamaica123 kingston1 kingston876 reggae123 bobmarley bobmarley1 irie1234 yardman1 rastafari 8765551234 sticker123 stickers123`
  .split(/\s+/)
  .filter(Boolean);
const SET = new Set(COMMON);

export function isCommonPassword(pw: string, context: { email?: string; name?: string } = {}): boolean {
  const lower = pw.toLowerCase();
  if (SET.has(lower)) return true;
  if (/^(.)\1+$/.test(pw)) return true; // aaaaaaaa
  if (/^(0123456789|1234567890|abcdefghij)/.test(lower) && lower.length <= 12) return true;
  const local = context.email?.split('@')[0]?.toLowerCase();
  if (local && local.length >= 4 && (lower === local || lower === context.email?.toLowerCase())) return true;
  return false;
}
