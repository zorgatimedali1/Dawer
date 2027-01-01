import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ToastProvider, useToast } from '@/components/ui/toast';

function Trigger() {
  const { toast } = useToast();
  return (
    <button
      type="button"
      onClick={() => toast({ title: 'Enregistré', description: 'Le programme est à jour.' })}
    >
      Déclencher
    </button>
  );
}

describe('ToastProvider', () => {
  it('renders a toast with a dismiss button and removes it after the exit animation', async () => {
    render(
      <ToastProvider>
        <Trigger />
      </ToastProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Déclencher' }));
    const status = await screen.findByRole('status');
    expect(status).toHaveTextContent('Enregistré');

    fireEvent.click(screen.getByRole('button', { name: 'Fermer' }));
    await waitFor(() => expect(screen.queryByRole('status')).toBeNull(), { timeout: 1000 });
  });

  it('exposes a localized notifications region', async () => {
    render(
      <ToastProvider>
        <Trigger />
      </ToastProvider>,
    );
    expect(screen.getByRole('region', { name: 'Notifications' })).toBeInTheDocument();
  });
});
