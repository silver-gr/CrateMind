import { Link, type LinkProps } from "react-router-dom";
import { openSettingsFromClick } from "../lib/settingsWindow";

/**
 * A link into Settings (`/settings?section=…`): a plain click opens the Settings window over the page and leaves the
 * page where it is; the href stays the old route, so a new tab or a copied link still lands on that section.
 */
export function SettingsLink({ to, onClick, ...props }: Omit<LinkProps, "to"> & { to: string }) {
  return <Link {...props} to={to} onClick={event => { onClick?.(event); openSettingsFromClick(event, to); }} />;
}
