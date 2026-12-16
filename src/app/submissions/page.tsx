import { redirect } from 'next/navigation';

export default function SubmissionsRedirectPage() {
  redirect('/problems?tab=submissions');
}
