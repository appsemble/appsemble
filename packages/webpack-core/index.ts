import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { logger } from '@appsemble/node-utils';
import CaseSensitivePathsPlugin from 'case-sensitive-paths-webpack-plugin';
import CssMinimizerPlugin from 'css-minimizer-webpack-plugin';
import HtmlWebpackPlugin, { type MinifyOptions } from 'html-webpack-plugin';
import MiniCssExtractPlugin from 'mini-css-extract-plugin';
import MinimizerPlugin from 'minimizer-webpack-plugin';
import rehypeAutolinkHeadings from 'rehype-autolink-headings';
import rehypeMdxCodeProps from 'rehype-mdx-code-props';
import rehypeMdxImportMedia from 'rehype-mdx-import-media';
import rehypeMdxTitle from 'rehype-mdx-title';
import rehypeSlug from 'rehype-slug';
import remarkFrontmatter from 'remark-frontmatter';
import remarkGfm from 'remark-gfm';
import remarkMdxFrontmatter from 'remark-mdx-frontmatter';
import { type Options } from 'sass';
import UnusedWebpackPlugin from 'unused-webpack-plugin';
import { type Configuration } from 'webpack';
import { GenerateSW, InjectManifest } from 'workbox-webpack-plugin';

import { rehypeMermaid } from './rehype/mermaid.js';
import { rehypeSearchIndex } from './rehype/searchIndex.js';
import { remarkRewriteLinks } from './remark/rewriteLinks.js';

const require = createRequire(import.meta.url);

const loaders = {
  css: require.resolve('css-loader'),
  mdx: require.resolve('@mdx-js/loader'),
  postcss: require.resolve('postcss-loader'),
  sass: require.resolve('sass-loader'),
  svgo: require.resolve('svgo-loader'),
  ts: require.resolve('ts-loader'),
};

interface CliConfigOptions {
  mode: 'development' | 'production';
}

const minify: MinifyOptions = {
  collapseBooleanAttributes: true,
  collapseInlineTagWhitespace: true,
  collapseWhitespace: true,
  minifyJS: true,
  processScripts: ['text/x-template'],
  removeAttributeQuotes: true,
  removeComments: true,
  removeOptionalTags: true,
  removeRedundantAttributes: true,
  removeScriptTypeAttributes: true,
  removeStyleLinkTypeAttributes: true,
  useShortDoctype: true,
};

const packagesDir = new URL('../', import.meta.url);
const rootDir = new URL('../', packagesDir);

/**
 * Build output the service workers leave out of their precache: HTML pages, source maps and license
 * files.
 */
const notPrecached = /\.(html|map|txt)$/;

/**
 * This webpack configuration is used by the Appsemble core parts.
 *
 * @param env The name of the environment to build.
 * @param argv Webpack arguments.
 * @returns A partial webpack configuration.
 */
function shared(env: string, { mode }: CliConfigOptions): Configuration {
  const production = mode === 'production';
  const projectURL = new URL(`${env}/`, packagesDir);
  const projectDir = fileURLToPath(new URL(env, packagesDir));
  const configFile = fileURLToPath(new URL('tsconfig.json', projectURL));
  const publicPath = production ? '/' : `/${env}/`;

  return {
    name: `@appsemble/${env}`,
    devtool: 'source-map',
    mode,
    entry: { [env]: [join(projectDir, 'index.tsx')] },
    output: {
      filename: production ? '[contenthash].js' : `${env}-[name].js`,
      publicPath,
      path: production ? fileURLToPath(new URL(`dist/${env}`, rootDir)) : `/${env}/`,
      chunkFilename: production ? '[contenthash].js' : '[id].js',
    },
    resolve: {
      conditionNames: ['ts-source', '...'],
      extensions: ['.js', '.ts', '.tsx', '.json'],
      extensionAlias: {
        '.js': ['.js', '.ts', '.tsx'],
        '.cjs': ['.cjs', '.cts'],
        '.mjs': ['.mjs', '.mts'],
      },
      fallback: {
        path: false,
      },
      modules: [join(projectDir, 'node_modules'), fileURLToPath(new URL('node_modules', rootDir))],
    },
    plugins: [
      new HtmlWebpackPlugin({
        template: fileURLToPath(new URL('index.html', projectURL)),
        filename: 'index.html',
        minify,
      }),
      new CaseSensitivePathsPlugin(),
      new MiniCssExtractPlugin({
        filename: production ? '[contenthash].css' : `${env}.css`,
      }),
      new UnusedWebpackPlugin({
        directories: [projectDir],
        exclude: [
          '**/*.test.{ts,tsx}.snap',
          '**/*.test.{ts,tsx}',
          '**/test-utils.{ts,tsx}',
          '**/*.d.ts',
          '**/*.md',
          '**/types.ts',
          '*.config.js',
          'mdx.ts',
          'vitest.setup.ts',
          'vitest.config.ts',
          'node_modules',
          'tsconfig.json',
        ],
        failOnUnused: production,
      }),
    ],
    optimization: {
      // MinimizerPlugin minifies with terser. webpack's own minifier, its default since 5.114, drops
      // an assignment that is read in the same expression, which breaks the studio.
      minimizer: [new MinimizerPlugin(), new CssMinimizerPlugin()],
    },
    module: {
      rules: [
        {
          test: /\.css$/,
          use: [
            MiniCssExtractPlugin.loader,
            {
              loader: loaders.css,
              options: {
                importLoaders: 1,
                modules: {
                  auto: true,
                  // Keep class names available on the default export, exactly as written in the CSS.
                  namedExport: false,
                  exportLocalsConvention: 'as-is',
                  localIdentName: production ? '[hash:base64:5]' : '[path][name]_[local]',
                },
              },
            },
            loaders.postcss,
          ],
        },
        {
          test: /\.s[ac]ss/,
          use: [
            MiniCssExtractPlugin.loader,
            { loader: loaders.css, options: { importLoaders: 1 } },
            {
              loader: loaders.sass,
              options: {
                sassOptions: {
                  // Sass prepends a byte order mark to output containing non-ASCII characters.
                  // Bundled after another stylesheet it lands mid-file, where it is parsed as part
                  // of the next selector and invalidates that rule.
                  charset: false,
                  logger: {
                    debug(message) {
                      logger.silly(message);
                    },
                    warn(message, { deprecation }) {
                      if (!deprecation) {
                        logger.verbose(message);
                      }
                    },
                  },
                } as Options<'async'>,
              },
            },
          ],
        },
        {
          test: /\.mdx?$/,
          use: [
            {
              loader: loaders.mdx,
              options: {
                providerImportSource: '@mdx-js/react',
                remarkPlugins: [
                  remarkFrontmatter,
                  remarkGfm,
                  remarkMdxFrontmatter,
                  remarkRewriteLinks,
                ],
                rehypePlugins: [
                  production && rehypeMermaid,
                  rehypeMdxImportMedia,
                  rehypeMdxCodeProps,
                  rehypeMdxTitle,
                  rehypeSlug,
                  [
                    rehypeAutolinkHeadings,
                    {
                      content: {
                        type: 'element',
                        tagName: 'span',
                        properties: {
                          className: ['fas', 'fa-link', 'fa-xs', 'has-text-grey-lighter', 'mr-2'],
                        },
                      },
                    },
                  ],
                  rehypeSearchIndex,
                ].filter(Boolean),
              },
            },
          ],
        },
        {
          test: /\.tsx?$/,
          loader: loaders.ts,
          options: {
            transpileOnly: true,
            configFile,
            // In transpileOnly mode ts-loader compiles each file with ts.transpileModule, which
            // cannot read package.json to detect the module format. Under the repo's `NodeNext`
            // setting it then emits CommonJS `require()` calls, which webpack cannot tree-shake, so
            // a single named import from a barrel package like @appsemble/utils drags in the whole
            // dependency tree. Emitting ES modules keeps imports statically analysable and
            // tree-shakable.
            compilerOptions: {
              module: 'esnext',
              moduleResolution: 'bundler',
              // The bundle includes sources from other workspaces, which lie outside the
              // project's own rootDir.
              rootDir: fileURLToPath(rootDir),
            },
          },
        },
        {
          test: /\.(gif|jpe?g|png|svg|ttf|woff2?)$/,
          type: 'asset/resource',
        },
        {
          test: /\.svg$/,
          loader: loaders.svgo,
        },
        {
          test: /\/esm\/.*\.js$/,
          include: /node_modules/,
          type: 'javascript/auto',
        },
      ],
    },
  };
}

/**
 * Create a Webpack configuration for Appsemble app.
 *
 * @param argv Webpack arguments.
 * @returns The Webpack configuration for Appsemble app.
 */
export function createAppConfig(argv: CliConfigOptions): Configuration {
  const config = shared('app', argv);
  config.plugins?.push(
    new HtmlWebpackPlugin({
      template: fileURLToPath(new URL('app/error.html', packagesDir)),
      filename: 'error.html',
      minify,
      chunks: [],
    }),
    new HtmlWebpackPlugin({
      template: fileURLToPath(new URL('app/password.html', packagesDir)),
      filename: 'password.html',
      minify,
      chunks: [],
    }),
    new InjectManifest({
      swSrc: fileURLToPath(new URL('../service-worker/index.ts', import.meta.url)),
      swDest: 'service-worker.js',
      injectionPoint: 'appAssets',
      manifestTransforms: [
        (entries) => ({
          manifest: entries
            .map((entry) => (entry.url === '/index.html' ? { ...entry, url: '/' } : entry))
            .filter(({ url }) => !notPrecached.test(url)),
        }),
      ],
    }),
  );
  return config;
}

/**
 * Create a Webpack configuration for Appsemble Studio.
 *
 * @param argv Webpack arguments.
 * @returns The Webpack configuration for Appsemble Studio.
 */
export function createStudioConfig(argv: CliConfigOptions): Configuration {
  const config = shared('studio', argv);
  if (argv.mode === 'production') {
    config.plugins?.push(
      new GenerateSW({
        // Some of our JavaScript assets are still too big to fit within the default cache limit.
        maximumFileSizeToCacheInBytes: 3 * 2 ** 20,
        exclude: [notPrecached],
        runtimeCaching: [
          {
            urlPattern: /^\/index.html|\/$/,
            handler: 'NetworkFirst',
          },
        ],
      }),
    );
  }
  return config;
}
