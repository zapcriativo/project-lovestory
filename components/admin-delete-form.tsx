"use client";

/** Botão de exclusão com confirmação do navegador. `action` é uma server action que lê o campo `id`. */
export function AdminDeleteForm({
  action,
  id,
  label,
  confirmMessage,
}: {
  action: (formData: FormData) => Promise<void>;
  id: string;
  label: string;
  confirmMessage: string;
}) {
  return (
    <form
      action={action}
      onSubmit={(e) => {
        if (!window.confirm(confirmMessage)) e.preventDefault();
      }}
      className="border-t border-line/60 pt-6"
    >
      <input type="hidden" name="id" value={id} />
      <button type="submit" className="text-sm text-muted underline-offset-2 hover:text-rose hover:underline">
        {label}
      </button>
    </form>
  );
}
