import { type BulmaColor, type BulmaSize, type IconReference, type Remapper } from '@appsemble/sdk';

/**
 * An object representing how a data field should be displayed.
 */
export interface Field {
  /**
   * The name of the field to read from to determine the value to show.
   *
   * No value will be rendered if undefined.
   */
  value?: Remapper;

  /**
   * The label to display.
   *
   * Will not render if undefined.
   */
  label?: Remapper;

  /**
   * The [Font Awesome icon](https://fontawesome.com/icons?m=free) to display in front of the label.
   *
   * Will not render if undefined.
   *
   * This can also be an `icon:<key>` reference to an icon from the app’s `icons`
   * registry.
   */
  icon?: IconReference;
}

/**
 * A generic interface for data with an ID field.
 */
export interface Item {
  id?: number | string;

  [key: string]: unknown;
}

export interface Button {
  /**
   * The color of the button.
   *
   * @default "primary"
   */
  color?: BulmaColor;

  /**
   * Whether the button should be disabled.
   *
   * If the resulting remapper value is truthy, the button will be disabled.
   */
  disabled?: Remapper;

  /**
   * The size of the button.
   *
   * @default "normal"
   */
  size?: BulmaSize;

  /**
   * The label to display inside of the button.
   */
  label?: Remapper;

  /**
   * An FontAwesome icon to display inside of the button.
   *
   * This is the only thing visible on mobile so it's required
   *
   * This can also be an `icon:<key>` reference to an icon from the app’s `icons`
   * registry.
   */
  icon: IconReference;

  /**
   * When set to true, the ‘light’ set of Bulma colors are used.
   */
  light?: boolean;

  /**
   * Whether the button should be rounded.
   */
  rounded?: boolean;

  /**
   * Whether the button should be full width or not.
   *
   * By default buttons only take up as much space as needed.
   */
  fullwidth?: boolean;

  /**
   * Whether the text and background colors should be inverted.
   */
  inverted?: boolean;

  /**
   * The name of the action to trigger when clicking on this field.
   *
   * @format action
   */
  onClick?: string;

  /**
   * Whether the button should display its colors in the outlines.
   */
  outlined?: boolean;

  /**
   * The title for the button.
   *
   * Describe what the button does. This helps with accessibility for people using screen readers.
   */
  title?: Remapper;
}

/**
 * The styling and icons of the button that expands and collapses a collapsible list.
 */
export interface CollapseButton extends Pick<Button, 'color' | 'inverted' | 'light' | 'outlined'> {
  /**
   * The size of the button.
   *
   * If not set, the button is normal sized on desktop and small on mobile.
   */
  size?: BulmaSize;

  /**
   * Whether the button should be rounded.
   *
   * @default true
   */
  rounded?: boolean;

  /**
   * The icon to show while the list is collapsed.
   *
   * If not set, the button shows a `chevron-down` icon, unless it shows a label.
   *
   * This can also be an `icon:<key>` reference to an icon from the app’s `icons`
   * registry.
   */
  expandIcon?: IconReference;

  /**
   * The icon to show while the list is expanded.
   *
   * If not set, the button shows a `chevron-up` icon, unless it shows a label.
   *
   * This can also be an `icon:<key>` reference to an icon from the app’s `icons`
   * registry.
   */
  collapseIcon?: IconReference;

  /**
   * The label to show next to the icon while the list is collapsed.
   *
   * The label is only shown on desktop; on mobile the button only shows the icon. The remapper
   * receives the items of the list.
   */
  expandLabel?: Remapper;

  /**
   * The label to show next to the icon while the list is expanded.
   *
   * The label is only shown on desktop; on mobile the button only shows the icon. The remapper
   * receives the items of the list.
   */
  collapseLabel?: Remapper;

  /**
   * Whether the icon is shown on the left or the right of the label.
   *
   * Only applies when the button shows both an icon and a label.
   *
   * @default "left"
   */
  iconPosition?: 'left' | 'right';
}

export interface ToggleButton {
  /**
   * Value should be true or false.
   */
  value: Remapper;

  /**
   * The button to show when value is set to true.
   */
  trueButton: Button;

  /**
   * The button to show when value is set to false.
   */
  falseButton: Button;
}

export interface Dropdown {
  /**
   * The text to show in the dropdown button.
   */
  label?: Remapper;

  /**
   * The icon to show in the dropdown button.
   *
   * This can also be an `icon:<key>` reference to an icon from the app’s `icons`
   * registry.
   */
  icon?: IconReference;

  /**
   * The list of options to display. Must have at least 1 option.
   *
   * @minItems 1
   */
  options: DropdownOption[];
}

export interface DropdownOption {
  /**
   * The text to show in the option.
   */
  label?: Remapper;

  /**
   * The icon to show in the option.
   *
   * This can also be an `icon:<key>` reference to an icon from the app’s `icons`
   * registry.
   */
  icon?: IconReference;

  /**
   * The action that will be called when selecting this option.
   *
   * @format action
   */
  onClick: string;
}

export interface Image {
  /**
   * The image to show in the cell.
   *
   * image can either be url or uploaded image
   */
  file: Remapper;

  /**
   * The alt text of the image.
   *
   * It also names the button that enlarges the image.
   */
  alt?: Remapper;

  /**
   * Is image rounded.
   *
   */
  rounded?: boolean;

  /**
   * Base size of the image.
   *
   * The displayed dimensions are calculated based on the aspect ratio.
   *
   * When set to `auto`, no fixed image dimensions are applied
   *
   * @default 48
   */
  size?: 'auto' | number;

  /**
   * The aspect ratio the image should be displayed in.
   *
   * @default square
   */
  aspectRatio?: '4:3' | '9:16' | '16:9' | 'square';

  /**
   * Open a fullscreen preview of the image when it is clicked.
   *
   * When false, clicking the image triggers the list item's `onClick` action instead of opening
   * the preview.
   *
   * @default true
   */
  openPreview?: boolean;
}

interface HeaderWithTitles {
  /**
   * The title of the list item
   */
  title: Remapper;

  /**
   * The subtitle of the list item
   */
  subtitle?: Remapper;
}

interface HeaderWithImage {
  /**
   * The image that is shown in the header before the titles.
   *
   * This can be either a full image path or an asset id.
   *
   * Cannot be set in combination with icon.
   */
  image: Image;
}

interface HeaderWithIcon {
  /**
   * The icon that is shown in the header before the titles.
   *
   * Cannot be set in combination with image.
   *
   * This can also be an `icon:<key>` reference to an icon from the app’s `icons`
   * registry.
   */
  icon: IconReference;
}

interface HeaderWithAssetIcon {
  /**
   * If this is set, the list header will try to fetch an asset with id equal to the header title.
   *
   * If such an asset is found,
   * an icon with its mimetype will be shown in the header before the titles.
   */
  showAssetIcon: true;
}

interface HeaderWithButton {
  /**
   * The definition of the contents and styling of the button in the header.
   *
   * Cannot be set in combination with toggleButton or dropdown.
   */
  button: Button;
}

interface HeaderWithToggleButton {
  /**
   * The definition of the contents and styling of the toggle button in the header.
   *
   * Cannot be set in combination with button or dropdown.
   */
  toggleButton: ToggleButton;
}

interface HeaderWithDropdown {
  /**
   * The definition of the contents and styling of the dropdown in the header.
   *
   * Cannot be set in combination with button or toggleButton.
   */
  dropdown: Dropdown;
}

type Header =
  | HeaderWithAssetIcon
  | HeaderWithButton
  | HeaderWithDropdown
  | HeaderWithIcon
  | HeaderWithImage
  | HeaderWithTitles
  | HeaderWithToggleButton
  | (HeaderWithAssetIcon & HeaderWithButton)
  | (HeaderWithAssetIcon & HeaderWithButton & HeaderWithTitles)
  | (HeaderWithAssetIcon & HeaderWithDropdown)
  | (HeaderWithAssetIcon & HeaderWithDropdown & HeaderWithTitles)
  | (HeaderWithAssetIcon & HeaderWithTitles)
  | (HeaderWithButton & HeaderWithIcon)
  | (HeaderWithButton & HeaderWithIcon & HeaderWithTitles)
  | (HeaderWithButton & HeaderWithImage)
  | (HeaderWithButton & HeaderWithImage & HeaderWithTitles)
  | (HeaderWithButton & HeaderWithTitles)
  | (HeaderWithDropdown & HeaderWithIcon)
  | (HeaderWithDropdown & HeaderWithIcon & HeaderWithTitles)
  | (HeaderWithDropdown & HeaderWithImage)
  | (HeaderWithDropdown & HeaderWithImage & HeaderWithTitles)
  | (HeaderWithDropdown & HeaderWithTitles)
  | (HeaderWithIcon & HeaderWithTitles)
  | (HeaderWithIcon & HeaderWithTitles & HeaderWithToggleButton)
  | (HeaderWithIcon & HeaderWithToggleButton)
  | (HeaderWithImage & HeaderWithTitles)
  | (HeaderWithImage & HeaderWithTitles & HeaderWithToggleButton)
  | (HeaderWithImage & HeaderWithToggleButton)
  | (HeaderWithTitles & HeaderWithToggleButton);

interface ContentWithFields {
  /**
   * A list of fields to display between the header and the footer.
   */
  fields: Field[];
}

interface ContentWithImage {
  /**
   * The image to be shown on the left of the fields in the list item content.
   */
  image: Image;
}

type Content = ContentWithFields | ContentWithImage | (ContentWithFields & ContentWithImage);

interface FooterWithContent {
  /**
   * The content to be shown in the footer
   */
  content: Remapper;
}

interface FooterWithButton {
  /**
   * The definition of the contents and styling of the button in the footer.
   *
   * Cannot be set in combination with toggleButton or dropdown.
   */
  button: Button;
}

interface FooterWithToggleButton {
  /**
   * The definition of the contents and styling of the toggle button in the footer.
   *
   * Cannot be set in combination with button or dropdown.
   */
  toggleButton: ToggleButton;
}

interface FooterWithDropdown {
  /**
   * The definition of the contents and styling of the dropdown in the footer.
   *
   * Cannot be set in combination with button or toggleButton.
   */
  dropdown: Dropdown;
}

type Footer =
  | FooterWithButton
  | FooterWithContent
  | FooterWithDropdown
  | FooterWithToggleButton
  | (FooterWithButton & FooterWithContent)
  | (FooterWithContent & FooterWithDropdown)
  | (FooterWithContent & FooterWithToggleButton);

interface ItemDefinition {
  /**
   * Optional header for the list item
   */
  header?: Header;

  /**
   * Optional content for the list item
   */
  content?: Content;

  /**
   * Optional footer for the list item
   */
  footer?: Footer;
}

declare module '@appsemble/sdk' {
  interface Messages {
    /**
     * The text that is shown when no data was found.
     */
    noData: never;

    /**
     * The text that is shown when something went wrong with fetching the data.
     */
    error: never;

    /**
     * The accessible name of the button that expands and collapses a list without a title.
     */
    toggleList: never;

    /**
     * The accessible label for closing an enlarged image.
     */
    closeImage: never;

    /**
     * The accessible label of an image without alt text that opens an enlarged view.
     */
    enlargeImage: never;

    /**
     * The accessible label for downloading the original image.
     */
    downloadImage: never;

    /**
     * The accessible label of the loader shown while data loads.
     */
    loading: never;

    /**
     * The accessible name of a dropdown without a label.
     */
    moreOptions: never;

    /**
     * The accessible name of the button that moves an item up.
     */
    moveUp: never;

    /**
     * The accessible name of the button that moves an item down.
     */
    moveDown: never;

    /**
     * The accessible name of the visually hidden control of an item without image alt text.
     */
    openItem: never;

    /**
     * The accessible name of the visually hidden control of an item, including its image alt text.
     */
    openNamedItem: { name: string };
  }

  interface Parameters {
    /**
     * The title to display above the list.
     */
    title?: Remapper;

    /**
     * Whether the list or the grouped lists should be collapsible.
     *
     * Will show the title in the collapse button if this is true.
     */
    collapsible?: boolean;

    /**
     * Whether the list should start in a collapsed state.
     *
     * Will only apply to the first list in grouped lists.
     */
    startCollapsed?: boolean;

    /**
     * The styling and icons of the button that expands and collapses the list.
     *
     * Only applies if `collapsible` is true.
     */
    collapseButton?: CollapseButton;

    /**
     * The property based on which the list should be split into multiple lists.
     */
    groupBy?: string;

    /**
     * Whether the list should be hidden if there is no data.
     *
     * Will not hide if undefined.
     */
    hideOnNoData?: boolean;

    /**
     * The properties that describe what an item will look like in the list
     */
    item: ItemDefinition;

    /**
     * An optional name of the field that contains the data.
     *
     * If not defined, received data will be treated as an array.
     */
    base?: string;

    /**
     * Whether items should be appended at the end of the list instead of replace the existing ones
     */
    appendData?: boolean;
  }

  interface Actions {
    /**
     * Action that gets triggered when clicking on a list item.
     *
     * If defined, an indicator will show up to show that the list item has a click action.
     */
    onClick: never;

    /**
     * Action that gets triggered when you drag and drop an item,
     * If you define this action the list items will be draggable.
     */
    onDrop: never;

    /**
     * Custom action mapping.
     */
    [key: string]: never;
  }

  interface EventListeners {
    /**
     * The event that is triggered when data is received.
     *
     * Compatible data that is received will be displayed. Must be a set of data.
     */
    data: never;

    /**
     * The event that emits the names of the groups to add grouped elements to in sorted order.
     */
    groups: never;

    /**
     * The event that resets the list.
     *
     * Commonly used with a filter.
     */
    reset: never;
  }
}
