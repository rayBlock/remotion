import {extend} from '@react-three/fiber';
import {ThreeCanvas} from '@remotion/three';
import React, {useCallback} from 'react';
import {useCurrentFrame, useVideoConfig} from 'remotion';
// TSL (three shading language) node builders — these compose the shader graph
// declaratively and only execute on WebGPURenderer.
import {mix, positionLocal, sin, uniform, vec3} from 'three/tsl';
// `three/webgpu` re-exports the full core PLUS the node-material classes
// (MeshStandardNodeMaterial, …). Base `three` does NOT contain them, so R3F's
// default catalogue can't resolve `<meshStandardNodeMaterial>`. The consumer
// must opt in by extending R3F's catalogue with the WebGPU namespace.
import * as THREE from 'three/webgpu';

// ── THE W4 DECISION, IN ONE LINE ──────────────────────────────────────────
// Consumer-side extend. We deliberately do NOT make <ThreeCanvas> auto-extend:
//  1. it would force an eager `three/webgpu` import on every consumer, even
//     WebGL ones;
//  2. extending with a namespace from a *different* three instance is what
//     causes "is not part of the THREE namespace" / instance-identity bugs —
//     so the consumer (who owns the single three copy) must be the one to do
//     it. Imperative node materials (built in JS) need no extend at all.
extend(THREE as unknown as Record<string, unknown>);

// A single TSL uniform we drive from useCurrentFrame(). Module scope so the
// node graph is built once; only `.value` changes per frame → deterministic.
const phase = uniform(0);

// Procedural color graph: a moving band along local Y, mixing two colors.
// `positionLocal` is the per-vertex object-space position; `sin(... + phase)`
// scrolls the band as `phase` advances with the frame.
const colorNode = mix(
	vec3(0.05, 0.35, 0.9),
	vec3(1.0, 0.65, 0.1),
	sin(positionLocal.y.mul(3).add(phase)).mul(0.5).add(0.5),
);

const TslBox: React.FC = () => {
	const frame = useCurrentFrame();
	const {fps} = useVideoConfig();
	const t = frame / fps;

	// Drive the shader from the frame (no useFrame) → frame-deterministic.
	phase.value = t * 2;

	return (
		<mesh rotation={[t * 0.6, t * 0.9, 0]}>
			<boxGeometry args={[2, 2, 2]} />
			{/* Declarative node material — only resolvable because we extend()ed
			    THREE from three/webgpu above. colorNode is a TSL graph, not a
			    plain color. */}
			<meshStandardNodeMaterial
				colorNode={colorNode}
				roughness={0.3}
				metalness={0.5}
			/>
		</mesh>
	);
};

export const ThreeWebGPUTSL: React.FC = () => {
	const {width, height} = useVideoConfig();

	// Confirm the backend is genuinely WebGPU (node materials would otherwise
	// silently fail / fall back).
	const onCreated = useCallback((state: {gl: unknown}) => {
		const gl = state.gl as {isWebGPURenderer?: boolean};
		// eslint-disable-next-line no-console
		console.log('[ThreeWebGPUTSL] isWebGPURenderer:', gl.isWebGPURenderer);
	}, []);

	return (
		<ThreeCanvas
			renderer="webgpu"
			width={width}
			height={height}
			style={{backgroundColor: '#06080f'}}
			camera={{fov: 55, position: [0, 0, 5]}}
			onCreated={onCreated}
		>
			<ambientLight intensity={0.5} />
			<directionalLight position={[5, 5, 5]} intensity={2.5} />
			<TslBox />
		</ThreeCanvas>
	);
};
