import { useBlock } from '@appsemble/preact';
import { type ComponentChildren } from 'preact';

interface ItemControlProps {
  readonly children: ComponentChildren;
  readonly className: string;
  readonly href: string | undefined;
  readonly onClick: (event: Event) => void;
}

/**
 * The link or button that runs the click action of a list item.
 */
export function ItemControl({
  children,
  className,
  href,
  onClick,
}: ItemControlProps): ComponentChildren {
  const { actions } = useBlock();

  return actions.onClick.type === 'noop' ? (
    children
  ) : actions.onClick.type === 'link' ? (
    <a className={className} href={href}>
      {children}
    </a>
  ) : (
    <button className={className} onClick={onClick} type="button">
      {children}
    </button>
  );
}
