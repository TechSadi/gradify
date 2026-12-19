import { WifiOff } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { EmptyState } from './EmptyState';

interface LoadErrorProps {
  title: string;
  /** What went wrong, safe to show. */
  message: string;
  onRetry: () => void;
}

/** In place of content that could not be loaded. */
export function LoadError({ title, message, onRetry }: LoadErrorProps) {
  return (
    <div role="alert">
      <EmptyState icon={WifiOff} title={title} description={message}>
        <Button onClick={onRetry}>Try again</Button>
      </EmptyState>
    </div>
  );
}
