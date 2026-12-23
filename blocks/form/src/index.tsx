import { type ActionError } from '@appsemble/lang-sdk';
import { bootstrap } from '@appsemble/preact';
import {
  Button,
  Form,
  FormButtons,
  FormComponentHelpPositionContext,
  Message,
} from '@appsemble/preact-components';
import { identity } from '@appsemble/utils';
import classNames from 'classnames';
import { recursive } from 'merge';
import { type RefObject, type VNode } from 'preact';
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'preact/hooks';

import { FormInput } from './components/FormInput/index.js';
import styles from './index.module.css';
import { type Field, type FieldEventParameters, type StringField, type Values } from '../block.js';
import { debounce } from './utils/debounce.js';
import { generateDefaultValidity } from './utils/generateDefaultValidity.js';
import { generateDefaultValues } from './utils/generateDefaultValues.js';
import { isFormValid } from './utils/validity.js';

const goToRef = (ref: RefObject<any>): void => {
  ref?.current?.scrollIntoView({ block: 'center' });
  ref?.current?.focus({ preventScroll: true });
};

const checkFileEquality = (file: File, otherFile: File): boolean =>
  file.name === otherFile.name && file.size === otherFile.size && file.type === otherFile.type;

bootstrap(
  ({
    actions,
    data,
    events,
    pageParameters,
    parameters: {
      autofill,
      dense = true,
      disableDefault = false,
      disabled,
      startDisabled = false,
      display = 'flex',
      errorSummaryPosition = 'bottom',
      fields: initialFields,
      fullWidth = false,
      helpPosition = 'below',
      hideErrorSummary = false,
      hideSubmitButton = false,
      longSubmissionDuration = 5000,
      previous,
      requirements,
      skipInitialLoad = false,
      submitErrorMessage,
      title,
    },
    path,
    ready,
    utils,
  }) => {
    const initialLoad = useRef(true);
    const [fields, setFields] = useState(initialFields ?? []);
    const defaultValues = useMemo<Values>(() => {
      const valuesFromData = generateDefaultValues(fields);

      if (disableDefault) {
        return valuesFromData;
      }

      return { ...valuesFromData, ...(data as Record<string, unknown>) };
    }, [data, disableDefault, fields]);
    const [formErrors, setFormErrors] = useState(
      Array.from<string | null | undefined>({ length: requirements?.length ?? 0 }).fill(null),
    );
    const [submitErrorResult, setSubmitErrorResult] = useState<string | null>(null);
    const [dataLoading, setDataLoading] = useState(!skipInitialLoad);
    const [fieldsLoading, setFieldsLoading] = useState(false);
    const [requirementsLoading, setRequirementsLoading] = useState(false);
    const [submitting, setSubmitting] = useState(false);
    const [values, setValues] = useState(defaultValues);
    const [lastChanged, setLastChanged] = useState<string | null>(null);
    const [hasTriedToSubmit, setHasTriedToSubmit] = useState<boolean>(false);
    const [longSubmission, setLongSubmission] = useState<boolean>(false);
    const [thumbnails, setThumbnails] = useState<(File | string)[]>([]);
    const [fieldsReady, setFieldsReady] = useState<Record<Field['name'], boolean>>({});

    const latestValues = useRef(values);
    latestValues.current = values;
    const editVersion = useRef(0);
    const editVersions = useRef(new Map<string, number>());
    const pendingEdits = useRef(new Set<string>());
    const loadVersion = useRef(0);
    const refreshAfterSave = useRef(false);
    const refreshForm = useRef<() => void>(null);

    useEffect(() => {
      editVersions.current.clear();
      pendingEdits.current.clear();
      refreshAfterSave.current = false;
    }, [pageParameters]);

    useEffect(() => {
      const newFieldsReady: Record<Field['name'], boolean> = {};
      for (const field of fields) {
        switch (field.type) {
          case 'file':
            newFieldsReady[field.name] = false;
            break;
          default:
            newFieldsReady[field.name] = true;
        }
      }
      setFieldsReady(newFieldsReady);
    }, [fields]);

    const errors = useMemo(
      () =>
        generateDefaultValidity(
          fields,
          values,
          utils,
          utils.formatMessage('invalidLabel'),
          defaultValues,
        ),
      [defaultValues, fields, utils, values],
    );

    const [fieldErrorLinks, setFieldErrorLinks] = useState<
      Record<string, { error: string; element: VNode; ref: RefObject<any> } | null>
    >({});

    const setFieldErrorLink = (
      fieldName: string,
      params: { ref: RefObject<any>; label: string; error: string },
    ): void => {
      if (params) {
        const { error, label, ref } = params;

        if (!fieldErrorLinks[fieldName] || fieldErrorLinks[fieldName]?.error !== error) {
          setFieldErrorLinks((prevState) => ({
            ...prevState,
            [fieldName]: {
              error,
              ref,
              element: (
                <button
                  className={styles['error-link']}
                  key={fieldName}
                  onClick={() => goToRef(ref)}
                  type="button"
                >
                  <span>
                    {label}: {error}
                  </span>
                </button>
              ),
            },
          }));
        }
      } else {
        if (fieldErrorLinks[fieldName]) {
          setFieldErrorLinks((prevState) => ({
            ...prevState,
            [fieldName]: null,
          }));
        }
      }
    };

    const firstFieldErrorLink = Object.values(fieldErrorLinks).find(
      (fieldErrorLink) => fieldErrorLink != null,
    );
    const errorLink = firstFieldErrorLink?.element;

    const sortedFieldErrorLinks = Object.values(fieldErrorLinks)
      .filter(
        (fieldErrorLink): fieldErrorLink is NonNullable<typeof fieldErrorLink> =>
          fieldErrorLink != null,
      )
      .sort(({ ref: { current: a } }, { ref: { current: b } }) => {
        if (!a || !b) {
          return Number(!a) - Number(!b);
        }
        return a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1;
      });

    const errorSummaryRef = useRef<HTMLElement>(null);
    const errorSummaryTitleId = useId();
    const [failedSubmitCount, setFailedSubmitCount] = useState(0);

    useEffect(() => {
      if (failedSubmitCount) {
        errorSummaryRef.current?.scrollIntoView({ block: 'start' });
        errorSummaryRef.current?.focus({ preventScroll: true });
      }
    }, [failedSubmitCount]);

    const lock = useRef<symbol>(null);

    const onChange = useCallback(
      (name: string, value: Values) => {
        setValues((oldValues) => ({ ...oldValues, [name]: value }));
        setLastChanged(name);
        setSubmitErrorResult(null);

        if (refreshForm.current) {
          editVersion.current += 1;
          const version = editVersion.current;
          editVersions.current.set(name, version);
          pendingEdits.current.add(name);
          const changedValues = { ...latestValues.current, [name]: value };
          latestValues.current = changedValues;

          events.emit
            .change({ values: changedValues, lastChanged: name }, undefined, {
              onActionsComplete(results) {
                const saved = results.some(
                  (result) =>
                    result != null &&
                    typeof result === 'object' &&
                    'savedField' in result &&
                    result.savedField === name,
                );
                if (editVersions.current.get(name) !== version || !saved) {
                  return;
                }
                pendingEdits.current.delete(name);
                if (!pendingEdits.current.size && refreshAfterSave.current) {
                  refreshForm.current?.();
                }
              },
            })
            .catch((error: unknown) => {
              if (
                refreshForm.current &&
                editVersions.current.get(name) === version &&
                !utils.isActionOwnerAbortError(error)
              ) {
                setSubmitErrorResult(utils.formatMessage('submitError'));
              }
            });
        }
      },
      [events, utils],
    );

    // A layout effect runs right after an edit, so the event is emitted even if the user leaves the
    // page straight away.
    useLayoutEffect(() => {
      if (!refreshForm.current || !lastChanged) {
        events.emit.change({ values, lastChanged });
      }

      if (!lastChanged) {
        return;
      }

      // Filter requirements whose dependencies haven’t changed and whose dependencies are valid.
      const pendingRequirements = requirements?.filter(
        ({ alwaysValidate, isValid }) =>
          alwaysValidate || (isValid.includes(lastChanged) && isFormValid(errors, isValid)),
      );

      // If there are no pending requirements checks, don’t run asynchronous validation.
      if (!pendingRequirements?.length) {
        return;
      }

      const token = Symbol('Async requirements lock');
      lock.current = token;
      setRequirementsLoading(true);

      const requirementErrors = new Map<number, string | null>();
      Promise.all(
        pendingRequirements.map((requirement) =>
          actions[requirement.action](values).then(
            (result) => {
              requirementErrors.set((requirements ?? []).indexOf(requirement), null);
              return result;
            },
            (errorResponse) => {
              const index = (requirements ?? []).indexOf(requirement);
              // The block was unmounted mid-validation, e.g. by switching tabs. The requirement
              // action was cancelled, not failed, so it does not count as a requirement error.
              if (utils.isActionOwnerAbortError(errorResponse)) {
                requirementErrors.set(index, null);
                return;
              }
              requirementErrors.set(
                index,
                requirement.errorMessage
                  ? (utils.remap(requirement.errorMessage, values, {
                      error: errorResponse,
                    }) as string)
                  : utils.formatMessage('formRequirementError'),
              );
            },
          ),
        ),
      )
        .then((patchedValues) => {
          if (lock.current !== token) {
            return;
          }
          setValues((oldValues) => Object.assign({}, oldValues, ...patchedValues));
          setLastChanged(null);
          setFormErrors((oldErrors) =>
            oldErrors.map((old, index) =>
              requirementErrors.has(index) ? requirementErrors.get(index) : old,
            ),
          );
        })
        .finally(() => {
          if (lock.current === token) {
            setRequirementsLoading(false);
          }
        });
    }, [actions, errors, events, lastChanged, requirements, utils, values]);

    const loading =
      dataLoading ||
      fieldsLoading ||
      requirementsLoading ||
      Object.values(fieldsReady).includes(false);

    const onSubmit = useCallback(async () => {
      if (!loading && !submitting) {
        setSubmitting(true);
        setSubmitErrorResult(null);

        const keys = fields.map((field) => field.name);

        if (!isFormValid(errors, keys) || formErrors.some(Boolean)) {
          setSubmitting(false);

          if (firstFieldErrorLink && utils.remap(hideErrorSummary, values)) {
            goToRef(firstFieldErrorLink.ref);
          } else if (errorSummaryPosition === 'top') {
            setFailedSubmitCount((count) => count + 1);
          }

          if (!hasTriedToSubmit) {
            return setHasTriedToSubmit(true);
          }

          return;
        }

        const longSubmissionTimeout = setTimeout(() => {
          setLongSubmission(true);
        }, longSubmissionDuration);

        try {
          await actions.onSubmit({
            ...(data as Record<string, unknown>),
            ...values,
            $thumbnails: thumbnails,
          });
        } catch (submitActionError: unknown) {
          // The block was unmounted mid-submit, e.g. by switching tabs. The submission was
          // cancelled, not failed, so there is nothing to report.
          if (utils.isActionOwnerAbortError(submitActionError)) {
            return;
          }
          // Log the error to the console for troubleshooting.
          // eslint-disable-next-line no-console
          console.error(submitActionError);

          if (submitErrorMessage) {
            setSubmitErrorResult(
              (utils.remap(submitErrorMessage, values, { error: submitActionError }) as string) ||
                utils.formatMessage('submitError'),
            );
            return;
          }

          let error = '';
          if (typeof submitActionError === 'string') {
            error = submitActionError;
            // If the error is an object we expect an axios response object
            // And we need to retrieve the deeply nested error message
            // First check if object is in expected shape
          } else if (typeof submitActionError === 'object' && submitActionError != null) {
            // Property names of the nested object
            const propertyNames = ['response', 'data', 'data', 'errors'];
            let nestedObj: any = { ...((submitActionError as ActionError).cause as Error) };

            // Check if the object contains all those props
            const objHasProps = (properties: string[]): boolean => {
              for (const prop of properties) {
                if (!Object.hasOwn(nestedObj, prop)) {
                  return false;
                }
                // The nested object become the new object
                // This is repeated until the last object, which contains the array of errors
                nestedObj = nestedObj[prop];

                if (nestedObj instanceof ArrayBuffer) {
                  try {
                    nestedObj = JSON.parse(
                      new TextDecoder('utf-8').decode(new Uint8Array(nestedObj as ArrayBuffer)),
                    );
                  } catch (parseError) {
                    // Log the error to the console for troubleshooting.
                    // eslint-disable-next-line no-console
                    console.error(parseError);
                    // eslint-disable-next-line no-console
                    console.error('Could not parse nested error');
                  }
                }
              }
              return true;
            };

            // Expected structure is an array of errors
            // Check to avoid exceptions otherwise
            if (
              objHasProps(propertyNames) &&
              Array.isArray(nestedObj) &&
              nestedObj.length > 0 &&
              'property' in nestedObj[0]
            ) {
              // Switch statement to determine the source of the error
              switch (nestedObj[0].property) {
                // In case of non-conforming email format
                case 'instance.email':
                  error =
                    'message' in nestedObj[0]
                      ? `'${nestedObj[0].instance}' ${nestedObj[0].message}`
                      : `'${nestedObj[0].instance}' does NOT conform to the email format.`;
                  break;
                default:
                  // Sets the cumulative stack message from the error object as the error
                  error = nestedObj[0].message;
                  break;
              }
            }
          }
          // Default message if not error is not set
          error = error === '' ? utils.formatMessage('submitError') : error;
          setSubmitErrorResult(error);
        } finally {
          clearTimeout(longSubmissionTimeout);
          setSubmitting(false);
          setLongSubmission(false);
        }
      }
    }, [
      loading,
      submitting,
      fields,
      errors,
      formErrors,
      firstFieldErrorLink,
      hideErrorSummary,
      errorSummaryPosition,
      longSubmissionDuration,
      hasTriedToSubmit,
      actions,
      data,
      values,
      thumbnails,
      submitErrorMessage,
      utils,
    ]);

    const onPrevious = useCallback(() => {
      actions.onPrevious?.(values);
    }, [actions, values]);

    useEffect(() => {
      const receiveFields = (d: FieldEventParameters): void => {
        setFieldsLoading(true);
        setFields(d.fields);
        setLastChanged(null);

        const newDefaultValues = generateDefaultValues(d.fields);

        if (d.keepValues) {
          setValues((currentValues) =>
            recursive(true, newDefaultValues, d.initialValues, currentValues),
          );
        } else {
          setValues(recursive(true, newDefaultValues, d.initialValues));
        }
        setSubmitErrorResult(null);
        setFieldsLoading(!d.fields?.length);
      };

      const hasFieldsEvent = events.on.fields(receiveFields);
      if (hasFieldsEvent && !initialFields) {
        setFieldsLoading(true);
      }

      return () => events.off.fields(receiveFields);
    }, [events, initialFields]);

    const receiveData = useCallback(
      (d: Values, preserved?: Set<string>) => {
        if (!preserved) {
          editVersions.current.clear();
          pendingEdits.current.clear();
          refreshAfterSave.current = false;
        }
        const receivedVersion = editVersion.current;
        const receivedLoad = loadVersion.current;
        const newValues = { ...defaultValues, ...d };
        latestValues.current = newValues;
        setDataLoading(false);
        setValues(newValues);
        setLastChanged(null);

        const requirementErrors = new Map<number, string | null>();
        Promise.all(
          requirements?.map((requirement) =>
            actions[requirement.action](newValues).then(
              () => requirementErrors.set(requirements.indexOf(requirement), null),
              (errorResponse) => {
                const index = requirements.indexOf(requirement);
                // The block was unmounted mid-validation, e.g. by switching tabs. The requirement
                // action was cancelled, not failed, so it does not count as a requirement error.
                if (utils.isActionOwnerAbortError(errorResponse)) {
                  requirementErrors.set(index, null);
                  return;
                }
                requirementErrors.set(
                  index,
                  requirement.errorMessage
                    ? (utils.remap(requirement.errorMessage, newValues, {
                        error: errorResponse,
                      }) as string)
                    : utils.formatMessage('formRequirementError'),
                );
              },
            ),
          ) ?? [],
        ).then((patchedValues) => {
          if (
            preserved &&
            (receivedVersion !== editVersion.current || receivedLoad !== loadVersion.current)
          ) {
            return;
          }
          setValues((oldValues) => {
            const patched = Object.assign({}, oldValues, ...patchedValues);
            for (const name of preserved ?? []) {
              patched[name] = oldValues[name];
            }
            return patched;
          });
          setFormErrors((oldErrors) =>
            oldErrors.map((old, index) =>
              requirementErrors.has(index) ? requirementErrors.get(index) : old,
            ),
          );
        });
      },
      [actions, defaultValues, requirements, utils],
    );

    const refreshData = useCallback(async () => {
      loadVersion.current += 1;
      const version = loadVersion.current;
      const edits = new Map(editVersions.current);
      const pending = new Set(pendingEdits.current);
      if (!pending.size) {
        refreshAfterSave.current = false;
      }

      try {
        const result = (await actions.onLoad({ ...pageParameters })) as Values;
        if (loadVersion.current !== version) {
          return;
        }
        if (!result) {
          setDataLoading(false);
          return;
        }

        const merged = { ...result };
        const preserved = new Set<string>();
        for (const [name, edit] of editVersions.current) {
          if (pending.has(name) || pendingEdits.current.has(name) || edits.get(name) !== edit) {
            merged[name] = latestValues.current[name];
            preserved.add(name);
          }
        }
        receiveData(merged, preserved);
        if (preserved.size) {
          refreshAfterSave.current = true;
          if (!pendingEdits.current.size) {
            refreshForm.current?.();
          }
        }
      } catch (error: unknown) {
        if (loadVersion.current === version && !utils.isActionOwnerAbortError(error)) {
          setSubmitErrorResult(utils.formatMessage('submitError'));
          setDataLoading(false);
        }
      }
    }, [actions, pageParameters, receiveData, utils]);

    const debouncedRequest = useMemo(
      () =>
        debounce(async (fieldValues: Values) => {
          if (!autofill?.action) {
            return;
          }
          if (autofill.action) {
            await actions[autofill.action](fieldValues).then((response) => {
              if (typeof response === 'object' && !Array.isArray(response)) {
                const newValues = response as Record<string, unknown>;
                for (const [key] of Object.entries(newValues)) {
                  newValues[key] ??= defaultValues[key];
                }
                setValues((prevValues) => ({ ...prevValues, ...newValues }));
                setLastChanged(null);
              }
              // TODO: Handle errors appropriately
            }, identity);
          }
        }, autofill?.delay),
      [actions, defaultValues, autofill],
    );

    useEffect(() => {
      // @ts-expect-error strictNullChecks
      if (autofill?.names.includes(lastChanged)) {
        debouncedRequest(values);
      }
    }, [lastChanged, debouncedRequest, values, autofill]);

    useEffect(() => {
      // If a listener or an onLoad action is present, wait until data has been received
      const receiveNewData = (d: Values): void => {
        loadVersion.current += 1;
        receiveData(d);
      };
      const hasListener = events.on.data(receiveNewData);
      const hasOnLoad = actions.onLoad?.type !== 'noop';
      if (hasOnLoad && events.on.refresh?.(refreshData)) {
        refreshForm.current = refreshData;
        refreshData();
      } else if (hasOnLoad) {
        (async () => {
          try {
            const result = (await actions?.onLoad?.({ ...pageParameters })) as Values;
            if (result) {
              receiveData(result);
            }
          } finally {
            if (!hasListener) {
              setDataLoading(false);
            }
          }
        })();
      }
      if (!skipInitialLoad || !initialLoad.current) {
        setDataLoading(hasListener || hasOnLoad);
      } else {
        initialLoad.current = false;
      }
      ready();
      return () => {
        loadVersion.current += 1;
        refreshForm.current = null;
        events.off.data?.(receiveNewData);
        events.off.refresh?.(refreshData);
      };
    }, [actions, events, ready, receiveData, refreshData, skipInitialLoad, pageParameters]);

    const disableSubmit = useMemo((): boolean => {
      if (loading || submitting || utils.remap(disabled, values)) {
        return true;
      }

      if (utils.remap(startDisabled, values)) {
        if (formErrors.some(Boolean) || !isFormValid(errors)) {
          return true;
        }
      } else if (hasTriedToSubmit) {
        if (formErrors.some(Boolean) || !isFormValid(errors)) {
          return true;
        }
      } else {
        return false;
      }

      return false;
    }, [
      loading,
      submitting,
      utils,
      disabled,
      values,
      hasTriedToSubmit,
      startDisabled,
      formErrors,
      errors,
    ]);

    useEffect(() => {
      const submit = (): Promise<void> | undefined => {
        if (!disableSubmit) {
          return onSubmit();
        }
      };
      events.on.submit(submit);
      return () => events.off.submit(submit);
    }, [disableSubmit, events, onSubmit]);

    const getFieldsContainerClass = (): string => {
      switch (display) {
        case 'flex':
          return classNames({
            [styles.wrapper]: fields.some((f: any) => f?.inline),
          });
        case 'grid':
          return classNames({
            [styles['wrapper-grid']]: true,
          });
        default:
          return classNames({
            [styles.wrapper]: fields.some((f: any) => f?.inline),
          });
      }
    };

    const addThumbnail = (thumbnail: File | string): void => {
      setThumbnails((oldThumbnails) => {
        if (typeof thumbnail === 'string') {
          if (!oldThumbnails.some((old) => typeof old === 'string' && old === thumbnail)) {
            return [...oldThumbnails, thumbnail];
          }
          return oldThumbnails;
        }
        return [...oldThumbnails, thumbnail];
      });
    };

    const removeThumbnail = (thumbnail: File | string): void => {
      setThumbnails((oldThumbnails) => {
        if (thumbnail) {
          const firstExistingIndex = oldThumbnails.findIndex((existingThumbnail) => {
            if (typeof existingThumbnail === 'string') {
              return typeof thumbnail === 'string' && thumbnail === existingThumbnail;
            }
            return typeof thumbnail !== 'string' && checkFileEquality(existingThumbnail, thumbnail);
          });
          oldThumbnails.splice(firstExistingIndex, 1);
        }
        return oldThumbnails;
      });
    };

    const show = useCallback(
      (field: Field) => field.show === undefined || Boolean(utils.remap(field.show, values)),
      [utils, values],
    );

    return (
      <Form
        className={`${fullWidth ? styles['root-full-width'] : styles.root} is-flex`}
        data-path={path}
        onSubmit={onSubmit}
      >
        {loading ? (
          <progress
            aria-label={utils.formatMessage('loading')}
            className="progress is-small is-primary"
          />
        ) : null}
        {title ? <div className="title">{utils.remap(title, data) as string}</div> : null}
        {/* eslint-disable-next-line jsx-a11y-x/prefer-tag-over-role */}
        <Message
          className={classNames(styles.error, { [styles.hidden]: !formErrors.some(Boolean) })}
          color="danger"
          role="status"
          tabIndex={formErrors.some(Boolean) ? 0 : undefined}
        >
          {/* Render the first form error */}
          <span>{formErrors.find(Boolean)}</span>
        </Message>
        <Message
          className={classNames(styles.error, { [styles.hidden]: submitErrorResult == null })}
          color="danger"
          role="alert"
          tabIndex={submitErrorResult == null ? undefined : 0}
        >
          <span>{submitErrorResult}</span>
        </Message>
        {errorSummaryPosition === 'top' &&
        sortedFieldErrorLinks.length > 0 &&
        hasTriedToSubmit &&
        !utils.remap(hideErrorSummary, values) ? (
          <section
            aria-labelledby={errorSummaryTitleId}
            className={styles['error-summary']}
            ref={errorSummaryRef}
            tabIndex={-1}
          >
            <Message color="danger">
              <div className={styles['error-link-container']}>
                <p id={errorSummaryTitleId}>{utils.formatMessage('fixErrors')}</p>
                <ul>
                  {sortedFieldErrorLinks.map(({ element }) => (
                    <li key={element.key}>{element}</li>
                  ))}
                </ul>
              </div>
            </Message>
          </section>
        ) : null}
        <FormComponentHelpPositionContext.Provider value={helpPosition}>
          <div className={getFieldsContainerClass()}>
            {fields
              .filter((f) => f.type === 'enum' || show(f))
              .map((f) => (
                <FormInput
                  addThumbnail={addThumbnail}
                  className={`mb-4 ${f.type === 'enum' && !show(f) ? 'is-hidden' : ''} ${classNames(
                    {
                      [styles.dense]: dense,
                      [styles['column-span']]:
                        ['fieldset', 'tags', 'file', 'selection', 'markdown'].includes(f.type) ||
                        (f as StringField).multiline,
                    },
                  )}`}
                  disabled={
                    dataLoading ||
                    submitting ||
                    Boolean(utils.remap(f.disabled, values[f.name], { values }))
                  }
                  display={display}
                  error={errors[f.name]}
                  field={f}
                  formDataLoading={dataLoading}
                  formValues={values}
                  hasTriedToSubmit={hasTriedToSubmit}
                  key={f.name}
                  name={f.name}
                  onChange={onChange}
                  readOnly={Boolean(utils.remap(f.readOnly, values[f.name], { values }))}
                  removeThumbnail={removeThumbnail}
                  setFieldErrorLink={setFieldErrorLink}
                  setFieldsReady={setFieldsReady}
                />
              ))}
          </div>
        </FormComponentHelpPositionContext.Provider>

        {errorSummaryPosition === 'bottom' &&
        errorLink &&
        hasTriedToSubmit &&
        !utils.remap(hideErrorSummary, values) ? (
          <div
            className={classNames(
              styles['error-link-container'],
              'is-flex is-flex-direction-column is-justify-content-flex-start',
            )}
            role="alert"
          >
            <span>{utils.formatMessage('fixErrors')}</span>
            {errorLink}
          </div>
        ) : null}

        <output className="is-flex is-flex-direction-column is-justify-content-flex-start text-left">
          {longSubmission &&
          !(formErrors.some(Boolean) || !isFormValid(errors)) &&
          !submitErrorResult ? (
            <span>{utils.formatMessage('longSubmissionWarning')}</span>
          ) : null}
        </output>

        <FormButtons className="mt-2">
          {previous ? (
            <Button className="mr-4" disabled={dataLoading || submitting} onClick={onPrevious}>
              {utils.formatMessage('previousLabel')}
            </Button>
          ) : null}
          {utils.remap(hideSubmitButton, values) ? null : (
            <Button color="primary" disabled={disableSubmit} type="submit">
              {utils.formatMessage('submitLabel')}
            </Button>
          )}
        </FormButtons>
      </Form>
    );
  },
);
