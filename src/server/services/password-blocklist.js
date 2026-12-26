/**
 * Bundled common/context password blocklist (021, NIST SP 800-63B-4).
 *
 * Entries are matched against the whole password, case-insensitively. Context
 * entries derived from the account email local part are checked too.
 */

/** @type {readonly string[]} */
export const COMMON_PASSWORDS = Object.freeze([
  'passwordpassword',
  'passwordpassword1',
  'passwordpassword123',
  'password1password',
  'password12345678',
  'passw0rdpassword',
  'p@ssw0rdpassword',
  '123456789012345',
  '1234567890123456',
  '12345678901234567890',
  '1234567890abcdef',
  '0123456789012345',
  'abcdef1234567890',
  'abcdefghijklmno',
  'abcdefghijklmnop',
  'abcdefghijklmnopqrst',
  'qwertyuiopasdfg',
  'qwertyuiopasdfgh',
  'qwertyuiop123456',
  'qwertyuiopasdfghjkl',
  'qwertyuiop12345',
  'qwerty123456789',
  'qwertyqwerty123',
  '1q2w3e4r5t6y7u8i',
  '1qaz2wsx3edc4rfv',
  'qazwsxedcrfvtgb',
  'asdfghjklzxcvbnm',
  'zxcvbnmasdfghjkl',
  'asdf1234asdf1234',
  'zxcvbnm123456789',
  'letmeinletmein',
  'letmeinletmein123',
  'letmeinplease123',
  'iloveyouiloveyou',
  'iloveyoumorethan',
  'iloveyou12345678',
  'welcomewelcome1',
  'welcome12345678',
  'adminadminadmin',
  'administrator123',
  'monkeymonkeymonkey',
  'footballfootball',
  'football12345678',
  'baseballbaseball',
  'baseball12345678',
  'basketball12345',
  'sunshine12345678',
  'sunshine123456789',
  'princessprincess',
  'princess12345678',
  'supermansuperman',
  'trustno1trustno1',
  'trustme123456789',
  '111111111111111',
  '000000000000000',
  '123123123123123',
  '654321654321654',
  'changeme12345678',
  'defaultpassword',
  'mypassword123456',
  'secretpassword12',
  'googlegooglegoogle',
  'facebookfacebook',
  'instagram1234567',
  'linkedinlinkedin',
  'winterwinterwinter',
  'summer2024summer',
  'spring2024spring',
  'autumn2024autumn',
  'christmas2024xx',
  'happybirthday123',
  'happynewyear2024',
  'newyearnewyear24',
  'whatever12345678',
  'nothing123456789',
  'shadowshadowshadow',
  'mastermastermaster',
  'michaelmichael12',
  'jenniferjennifer',
  'jordanjordan1234',
  'charliecharlie12',
  'danielfootball12',
  'computer12345678',
  'internet12345678',
  'security12345678',
]);

const COMMON_SET = new Set(COMMON_PASSWORDS);

/**
 * Whether a candidate password is blocked (whole-password, case-insensitive).
 * Context entries are generated from the account email local part and matched
 * as whole passwords.
 * @param {unknown} password
 * @param {{email?: string}} [opts]
 * @returns {boolean}
 */
export function isBlockedPassword(password, opts = {}) {
  if (typeof password !== 'string') return false;
  const candidate = password.toLowerCase();
  if (COMMON_SET.has(candidate)) return true;

  const email = typeof opts.email === 'string' ? opts.email.trim().toLowerCase() : '';
  const localPart = email ? email.split('@')[0] : '';
  if (!localPart) return false;

  const contextEntries = [
    localPart + localPart,
    localPart + localPart + localPart,
    localPart + '1234567890',
    localPart + 'buujai',
    'buujai' + localPart,
  ];
  for (const entry of contextEntries) {
    if (entry === candidate) return true;
  }
  return false;
}
