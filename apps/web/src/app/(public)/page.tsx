import { Faq } from '@/features/home/Faq';
import { Features } from '@/features/home/Features';
import { Hero } from '@/features/home/Hero';
import { Steps } from '@/features/home/Steps';
import { StudentBand } from '@/features/home/StudentBand';

export default function HomePage() {
  return (
    <>
      <Hero />
      <Steps />
      <Features />
      <StudentBand />
      <Faq />
    </>
  );
}
