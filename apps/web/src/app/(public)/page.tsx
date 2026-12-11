import { NotBuiltYet } from '@/components/common/NotBuiltYet';
import { APP_NAME } from '@/config';

/** Placeholder until the homepage is built. */
export default function HomePage() {
  return (
    <>
      <h1 className="text-center text-page-title-sm md:text-page-title">{APP_NAME}</h1>
      <NotBuiltYet />
    </>
  );
}
