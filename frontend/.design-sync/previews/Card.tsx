import { Card, CardHeader, CardTitle, CardDescription, CardContent, CardFooter, Button } from 'cratemind-frontend'

// Not used in the app (since 2026-12-03): panels are GlassPanel. The shadcn card, as it renders on the app's ground.
function Surface({ children }: { children: React.ReactNode }) {
  return (
    <div data-theme="dark" className="rounded-lg bg-cm-bg p-4 font-sans text-cm-text">
      {children}
    </div>
  )
}

/** Header, content and footer. Replaced by GlassPanel in the app. */
export const Basic = () => {
  return (
    <Surface>
      <Card className="max-w-sm">
        <CardHeader>
          <CardTitle>Ανάλυση BPM + Key</CardTitle>
          <CardDescription>412 κομμάτια περιμένουν ανάλυση.</CardDescription>
        </CardHeader>
        <CardContent>
          <p className="text-sm text-cm-muted">Η ανάλυση τρέχει τοπικά και δεν αλλάζει τα αρχεία σου.</p>
        </CardContent>
        <CardFooter className="gap-2">
          <Button size="sm">Ανάλυση τώρα</Button>
          <Button variant="outline" size="sm">Αργότερα</Button>
        </CardFooter>
      </Card>
    </Surface>
  )
}
