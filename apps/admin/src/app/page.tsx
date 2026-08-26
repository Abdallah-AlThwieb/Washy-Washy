import { redirect } from 'next/navigation';

/** The board is the job; nobody wants a landing page in an ops console. */
export default function Home() {
  redirect('/board');
}
