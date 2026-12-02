/** The only shape of a user that ever leaves the API: no password hash. */
export function toPublicUser(user) {
  return { id: user._id.toString(), email: user.email };
}
