import {ThreeCanvas} from '@remotion/three';
import React, {useCallback} from 'react';
import {interpolate, useCurrentFrame, useVideoConfig} from 'remotion';

// Spinning, scaling, color-cycling torus knot rendered through a WebGPURenderer.
// Drives every transform from useCurrentFrame() (no useFrame), so it is
// frame-deterministic and renders identically under `npx remotion render`.
const Knot: React.FC = () => {
	const frame = useCurrentFrame();
	const {fps} = useVideoConfig();
	const t = frame / fps;

	const scale = interpolate(Math.sin(t * 2), [-1, 1], [0.8, 1.3]);

	return (
		<mesh
			rotation={[t * 0.8, t * 1.1, t * 0.4]}
			scale={scale}
			position={[0, 0, 0]}
		>
			<torusKnotGeometry args={[1.1, 0.38, 220, 36]} />
			<meshStandardMaterial
				color={[
					Math.sin(t * 1.2) * 0.5 + 0.5,
					Math.cos(t * 0.9) * 0.5 + 0.5,
					Math.sin(t * 0.6) * 0.5 + 0.5,
				]}
				roughness={0.25}
				metalness={0.6}
			/>
		</mesh>
	);
};

export const ThreeWebGPU: React.FC = () => {
	const {width, height} = useVideoConfig();

	// Prove the backend is actually WebGPU (not a silent WebGL fallback).
	const onCreated = useCallback((state: {gl: unknown}) => {
		const gl = state.gl as {
			isWebGPURenderer?: boolean;
			backend?: {isWebGPUBackend?: boolean};
		};
		// eslint-disable-next-line no-console
		console.log(
			'[ThreeWebGPU] isWebGPURenderer:',
			gl.isWebGPURenderer,
			'| isWebGPUBackend:',
			gl.backend?.isWebGPUBackend,
		);
	}, []);

	return (
		<ThreeCanvas
			renderer="webgpu"
			width={width}
			height={height}
			style={{backgroundColor: '#0b1020'}}
			camera={{fov: 60, position: [0, 0, 5]}}
			onCreated={onCreated}
		>
			<ambientLight intensity={0.4} />
			<directionalLight position={[5, 5, 5]} intensity={2.5} />
			<pointLight position={[-5, -3, 2]} intensity={30} color="#4f9dff" />
			<Knot />
		</ThreeCanvas>
	);
};
