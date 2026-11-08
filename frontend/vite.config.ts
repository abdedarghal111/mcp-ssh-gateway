/**
 * @file Configuración de Vite para el panel: Svelte, Tailwind y el proxy hacia el backend en desarrollo.
 */

import { defineConfig } from 'vite'
import { svelte } from '@sveltejs/vite-plugin-svelte'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
    // La raíz es esta carpeta aunque el comando se lance desde la raíz del repositorio.
    root: import.meta.dirname,
    // Vite ya minifica el CSS; la optimización de Tailwind avisaba por el `@charset` de Bootstrap dentro de su capa.
    plugins: [tailwindcss({ optimize: false }), svelte()],
    server: {
        // En desarrollo el backend corre aparte; en producción él mismo sirve el build y no hace falta CORS.
        proxy: {
            '/api': 'http://localhost:4000',
            '/ws': { target: 'ws://localhost:4000', ws: true },
        },
    },
})
