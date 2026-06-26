import type {RootState} from '@react-three/fiber';
import {Canvas, useThree} from '@react-three/fiber';
import React, {
	useCallback,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from 'react';
import {
	Internals,
	useCurrentFrame,
	useDelayRender,
	useRemotionEnvironment,
} from 'remotion';
import {SuspenseLoader} from './SuspenseLoader';
import {validateDimension} from './validate';

export type ThreeCanvasProps = React.ComponentProps<typeof Canvas> & {
	readonly width: number;
	readonly height: number;
	readonly children: React.ReactNode;
	/**
	 * Which Three.js renderer backend to use.
	 * - `'webgl'` (default): the classic `WebGLRenderer`. Behaviour is unchanged.
	 * - `'webgpu'`: lazily creates a `WebGPURenderer` (from `three/webgpu`) and
	 *   switches to an async per-frame stepper that waits for the GPU queue to
	 *   drain before each frame is captured. Required for TSL / node materials.
	 */
	readonly renderer?: 'webgl' | 'webgpu';
	/**
	 * Only relevant when `renderer="webgpu"`. When `true` (default), shaders are
	 * pre-compiled before the first frame. WebGPU compiles pipelines lazily, so
	 * without this the first rendered frame can be blank.
	 */
	readonly warmup?: boolean;
};

const Scale = ({
	width,
	height,
}: {
	readonly width: number;
	readonly height: number;
}) => {
	const {set, setSize: threeSetSize} = useThree();
	const [setSize] = useState(() => threeSetSize);
	useLayoutEffect(() => {
		setSize(width, height);
		set({setSize: () => null});
		return () => set({setSize});
	}, [setSize, width, height, set]);
	return null;
};

// WebGL: render synchronously. WebGL-under-ANGLE has a stable drawing buffer by
// the time the effect returns, so a single `advance()` is enough.
const ManualFrameRenderer = ({
	onRendered,
}: {
	readonly onRendered: () => void;
}) => {
	const {advance} = useThree();
	const frame = useCurrentFrame();

	useEffect(() => {
		advance(performance.now());
		onRendered();
	}, [frame, advance, onRendered]);

	return null;
};

// WebGPU: render asynchronously. Unlike WebGL, WebGPU submits work to a GPU
// queue that completes *after* the synchronous `advance()` returns, so a naive
// single advance races the screenshot and yields blank/half-drawn frames. We
// therefore (1) precompile pipelines once up front (warmup) and (2) double
// `advance()` + `await device.queue.onSubmittedWorkDone()` every frame so the
// frame is fully resolved before `onRendered` clears its delayRender handle.
//
// This mirrors the async per-frame pattern Remotion already uses in
// `<HtmlInCanvas>` (`delayRender` → await GPU work → `continueRender`).
const WebGPUFrameRenderer = ({
	onRendered,
	warmup,
}: {
	readonly onRendered: () => void;
	readonly warmup: boolean;
}) => {
	const {advance, gl, scene, camera} = useThree();
	const frame = useCurrentFrame();
	// State (not a ref): toggling it must re-run the per-frame effect so the
	// FIRST rendered frame draws even when it isn't frame 0 (e.g. `renderStill`
	// or a `--frames` range starting mid-clip). With a ref, the per-frame
	// effect's deps would never change after warmup → that frame's delayRender
	// would never clear → timeout.
	const [warmupDone, setWarmupDone] = useState(false);
	const {delayRender, continueRender} = useDelayRender();

	const [warmupHandle] = useState(() =>
		delayRender('Warming up <ThreeCanvas renderer="webgpu" />'),
	);

	const flushQueue = useCallback(async () => {
		// `gl` is a WebGPURenderer; its backend exposes the underlying GPUDevice.
		const backend = (
			gl as unknown as {
				backend?: {
					device?: {queue?: {onSubmittedWorkDone: () => Promise<void>}};
				};
			}
		).backend;
		if (backend?.device?.queue) {
			await backend.device.queue.onSubmittedWorkDone();
		}
	}, [gl]);

	useEffect(() => {
		const doWarmup = async () => {
			// Call `compile` on the renderer (bound) — extracting it into a
			// variable and calling it unbound breaks `this` inside the renderer.
			const renderer = gl as unknown as {
				compile?: (scene: unknown, camera: unknown) => void;
			};
			if (warmup && typeof renderer.compile === 'function') {
				renderer.compile(scene, camera);
			}

			advance(performance.now());
			await flushQueue();
			advance(performance.now());
			await flushQueue();

			setWarmupDone(true);
			continueRender(warmupHandle);
		};

		doWarmup();
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, []);

	// Per-frame rendering. Re-runs when `frame` changes OR when warmup completes,
	// so the first rendered frame always draws regardless of its index.
	useEffect(() => {
		if (!warmupDone) {
			return;
		}

		const renderFrame = async () => {
			advance(performance.now());
			await flushQueue();
			advance(performance.now());
			await flushQueue();
			onRendered();
		};

		renderFrame();
	}, [frame, warmupDone, advance, flushQueue, onRendered]);

	return null;
};

// Lazily creates a `WebGPURenderer`. The specifier must stay a string
// *literal* so bundlers (webpack/esbuild) can statically resolve and
// code-split it — a variable specifier defeats analysis and fails at runtime
// with "Cannot find module". Because it is a dynamic `import()`, the WebGPU
// build is only fetched when a consumer actually opts into `renderer="webgpu"`.
const WEBGPU_UNAVAILABLE_MESSAGE =
	'<ThreeCanvas renderer="webgpu" /> needs WebGPU, but it is not available in ' +
	'this environment.\n' +
	'• During `remotion render` / `renderStill`: the default `headless-shell` ' +
	'has no WebGPU — pass `--chrome-mode=chrome-for-testing` (and render on a ' +
	'machine with a GPU; verify with `remotion gpu --chrome-mode=chrome-for-testing`).\n' +
	'• In a browser / Studio: use a WebGPU-capable browser (recent Chrome/Edge).\n' +
	'• Otherwise use the default `renderer="webgl"`.';

const createWebGPURenderer = async (defaultProps: {
	canvas: HTMLCanvasElement;
}) => {
	// Fail fast with an actionable message. Without this, a missing device
	// surfaces as a cryptic `TypeError: ..._isDeviceLost` thrown deep inside
	// WebGPURenderer.init(), which gives the user no idea that the real problem
	// is "this environment has no WebGPU".
	if (
		typeof navigator === 'undefined' ||
		!(navigator as Navigator & {gpu?: unknown}).gpu
	) {
		throw new Error(WEBGPU_UNAVAILABLE_MESSAGE);
	}

	const adapter = await (
		navigator as Navigator & {
			gpu: {requestAdapter: () => Promise<unknown>};
		}
	).gpu.requestAdapter();
	if (!adapter) {
		// `navigator.gpu` exists but no adapter could be acquired (e.g. GPU
		// blocklisted, software-only context without a fallback adapter).
		throw new Error(WEBGPU_UNAVAILABLE_MESSAGE);
	}

	const {WebGPURenderer} = await import('three/webgpu');
	const renderer = new WebGPURenderer({
		canvas: defaultProps.canvas,
		antialias: true,
		trackTimestamp: true,
	});
	try {
		await renderer.init();
	} catch (err) {
		// Wrap any late init failure (device lost mid-setup) so the actionable
		// guidance is still surfaced, with the original error chained.
		throw new Error(WEBGPU_UNAVAILABLE_MESSAGE, {cause: err});
	}
	return renderer;
};

/*
 * @description A wrapper for React Three Fiber's <Canvas /> which synchronizes with Remotion's useCurrentFrame().
 * @see [Documentation](https://www.remotion.dev/docs/three-canvas)
 */
export const ThreeCanvas = (props: ThreeCanvasProps) => {
	const {
		children,
		width,
		height,
		style,
		frameloop,
		onCreated,
		renderer = 'webgl',
		warmup = true,
		gl,
		...rest
	} = props;
	const {isRendering} = useRemotionEnvironment();
	const {delayRender, continueRender} = useDelayRender();
	const contexts = Internals.useRemotionContexts();
	const frame = useCurrentFrame();

	const isWebGPU = renderer === 'webgpu';

	const [waitForCreated] = useState(() =>
		delayRender('Waiting for <ThreeCanvas/> to be created'),
	);
	const frameDelayHandle = useRef<number | null>(null);

	validateDimension(width, 'width', 'of the <ThreeCanvas /> component');
	validateDimension(height, 'height', 'of the <ThreeCanvas /> component');

	const actualStyle = {
		width,
		height,
		...style,
	};

	// When opting into WebGPU and no custom `gl` is supplied, provide a
	// WebGPURenderer factory. R3F 9 accepts an async `gl` factory.
	const resolvedGl = isWebGPU ? (gl ?? (createWebGPURenderer as never)) : gl;

	const remotion_onCreated: typeof onCreated = useCallback(
		(state: RootState) => {
			// For WebGL we kick off the first frame here. For WebGPU the warmup in
			// <WebGPUFrameRenderer> owns the first draw (the renderer isn't ready
			// synchronously and a bare advance would race the GPU queue).
			if (isRendering && !isWebGPU) {
				state.advance(performance.now());
			}

			continueRender(waitForCreated);
			onCreated?.(state);
		},
		[onCreated, waitForCreated, continueRender, isRendering, isWebGPU],
	);

	useLayoutEffect(() => {
		if (!isRendering || frame === 0) {
			return;
		}

		frameDelayHandle.current = delayRender(
			`Waiting for R3F to render frame ${frame}`,
		);

		return () => {
			if (frameDelayHandle.current !== null) {
				continueRender(frameDelayHandle.current);
			}
		};
	}, [frame, isRendering, delayRender, continueRender]);

	const handleRendered = useCallback(() => {
		if (frameDelayHandle.current !== null) {
			continueRender(frameDelayHandle.current);
			frameDelayHandle.current = null;
		}
	}, [continueRender]);

	return (
		<SuspenseLoader>
			<Canvas
				style={actualStyle}
				{...rest}
				gl={resolvedGl}
				frameloop={isRendering ? 'never' : (frameloop ?? 'always')}
				onCreated={remotion_onCreated}
			>
				<Scale width={width} height={height} />
				<Internals.RemotionContextProvider contexts={contexts}>
					{isRendering ? (
						isWebGPU ? (
							<WebGPUFrameRenderer
								onRendered={handleRendered}
								warmup={warmup}
							/>
						) : (
							<ManualFrameRenderer onRendered={handleRendered} />
						)
					) : null}
					{children}
				</Internals.RemotionContextProvider>
			</Canvas>
		</SuspenseLoader>
	);
};
