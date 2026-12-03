import { Alert, AlertTitle, AlertDescription, Icons } from 'cratemind-frontend'

// Not used in the app (since 2026-12-03): messages are toasts or a line of text beside their control.
function Surface({ children }: { children: React.ReactNode }) {
  return (
    <div data-theme="dark" className="rounded-lg bg-cm-bg p-4 font-sans text-cm-text">
      {children}
    </div>
  )
}

/** The default alert with an icon. The app shows such a message as a toast instead. */
export const Default = () => {
  return (
    <Surface>
      <Alert className="max-w-md">
        <Icons.Info />
        <AlertTitle>Η σάρωση ολοκληρώθηκε</AlertTitle>
        <AlertDescription>Βρέθηκαν 38 νέα κομμάτια· η ανάλυση BPM + Key ξεκινά μόνη της.</AlertDescription>
      </Alert>
    </Surface>
  )
}

/** The destructive variant. */
export const Destructive = () => {
  return (
    <Surface>
      <Alert variant="destructive" className="max-w-md">
        <Icons.CircleAlert />
        <AlertTitle>Ο φάκελος μουσικής δεν βρέθηκε</AlertTitle>
        <AlertDescription>Αν είναι σε εξωτερικό δίσκο, σύνδεσέ τον και ξεκίνα τη σάρωση ξανά.</AlertDescription>
      </Alert>
    </Surface>
  )
}
