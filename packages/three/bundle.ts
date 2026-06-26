import {build} from 'bun';

if (process.env.NODE_ENV !== 'production') {
	throw new Error('This script must be run using NODE_ENV=production');
}

const output = await build({
	entrypoints: ['src/index.ts'],
	naming: '[name].mjs',
	external: [
		'react',
		'remotion',
		'@remotion/media-utils',
		'remotion/no-react',
		'react/jsx-runtime',
		'@react-three/fiber',
		// `three` (and the WebGPU/TSL subpaths) must stay external so the
		// consumer's single copy is used. Inlining `three/webgpu` here would ship
		// a second copy of three in the bundle → "Multiple instances of Three.js"
		// and cross-instance renderer/node failures for WebGPU consumers.
		'three',
		'three/webgpu',
		'three/tsl',
		'three/src/textures/VideoTexture.js',
		'three/src/loaders/TextureLoader.js',
	],
});

const [file] = output.outputs;
const text = await file.text();

await Bun.write('dist/esm/index.mjs', text);

export {};
