import { directory, googleError } from './auth.js';

/** Add `email` to a Google Group. Returns false if they were already a member. */
export async function addToGroup(groupEmail: string, email: string): Promise<boolean> {
  try {
    await directory.members.insert({
      groupKey: groupEmail,
      requestBody: { email, role: 'MEMBER' },
    });
    return true;
  } catch (err) {
    if (googleError(err).status === 409) return false; // "Member already exists"
    throw err;
  }
}
