import { redirect } from 'next/navigation';

/**
 * Legacy Admin Review Queue route.
 * Community problems now publish instantaneously with community vote auto-moderation.
 */
export default function SetterReviewRedirectPage() {
  redirect('/setter');
}
