import { Link } from 'react-router';
import FullPageMessage from '../components/FullPageMessage';

export default function NotFoundPage() {
  return (
    <FullPageMessage title="Page not found">
      <p className="mt-2 text-sm text-slate-500">That address does not exist.</p>
      <Link
        to="/"
        className="mt-5 inline-block rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-700"
      >
        Go to the start page
      </Link>
    </FullPageMessage>
  );
}