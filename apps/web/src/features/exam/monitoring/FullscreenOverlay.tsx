import { LoaderCircle, Maximize } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { BlockingOverlay } from '../BlockingOverlay';
import { STUDENT_EXAM } from '../messages';

const { monitoring: copy } = STUDENT_EXAM;

interface FullscreenOverlayProps {
  /** The student was in full screen and left it. */
  hasLeft: boolean;
  /** The browser has not answered yet. */
  isAsking: boolean;
  /** Runs inside the click, which browsers ask for. */
  onEnter: () => void;
}

/** Over a Strict exam until the page is in full screen (step 6.1). The timer keeps running. */
export function FullscreenOverlay({ hasLeft, isAsking, onEnter }: FullscreenOverlayProps) {
  const { title, action } = hasLeft ? copy.left : copy.first;
  return (
    <BlockingOverlay icon={Maximize} title={title} {...(hasLeft ? { body: copy.left.body } : {})}>
      <Button
        size="lg"
        disabled={isAsking}
        aria-busy={isAsking}
        onClick={onEnter}
        className="w-full sm:w-auto"
      >
        {isAsking && (
          <LoaderCircle aria-hidden="true" className="animate-spin motion-reduce:animate-none" />
        )}
        {action}
      </Button>
    </BlockingOverlay>
  );
}
