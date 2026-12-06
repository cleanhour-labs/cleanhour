// Which signed-in calls the site forwards to the sign-up API (method + path). Anything else is a 404.
const NAME = "[a-z0-9](?:[a-z0-9-]{1,22}[a-z0-9])";
const ALLOWED = [
  /^GET me$/,
  /^POST join\/(?:buyer|buyer\/owner|seller|seller\/check)$/,
  /^POST approve\/(?:prepare|submit)$/,
  new RegExp(`^(?:GET|POST) plants\\/${NAME}\\/withdraw$`),
  new RegExp(`^(?:GET|POST) agents\\/${NAME}\\/allowance$`),
  new RegExp(`^POST agents\\/${NAME}\\/allowance\\/confirm$`),
  new RegExp(`^POST agents\\/${NAME}\\/retire$`),
];

export const allowedCall = (method: string, path: string) => ALLOWED.some((r) => r.test(`${method} ${path}`));
