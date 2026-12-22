import { type ActionCreator } from './index.js';

export const dialog: ActionCreator<'dialog'> = ({
  definition: { blocks, closable = true, fullscreen = false, title },
  prefix,
  prefixIndex,
  showDialog,
  getSignal,
}) => [
  (data) =>
    new Promise((resolve, reject) => {
      const close = showDialog?.({
        actionCreators: {
          'dialog.error': () => [
            (error) => {
              reject(error);
              close?.();
              return error;
            },
          ],
          'dialog.ok': () => [
            (result) => {
              resolve(result);
              close?.();
              return result;
            },
          ],
        },
        blocks,
        closable,
        data,
        close() {
          close?.();
          // eslint-disable-next-line prefer-promise-reject-errors
          reject();
        },
        fullscreen,
        prefix,
        prefixIndex,
        signal: getSignal?.(),
        title,
      });
    }),
];
