/**
 * @file Servicio del panel ya compilado. En desarrollo el panel corre aparte con Vite y solo se avisa de ello.
 */

import { existsSync } from 'node:fs'
import path from 'node:path'
import express, { type Express } from 'express'

/** Monta el build de Vite (`frontend/dist`) en la aplicación Express. */
export class FrontendStatic {
    /**
     * Se monta al final, para que el comodín no intercepte `/api` ni `/mcp`.
     * @param distDir Carpeta absoluta del build.
     */
    static mount(app: Express, distDir: string): void {
        const indexPath = path.join(distDir, 'index.html')
        if (!existsSync(indexPath)) {
            app.get('/', (_req, res) => {
                res.send('Backend de mcp-gateway en marcha. El panel está en http://localhost:5173 (pnpm dev).')
            })
            return
        }
        app.use(express.static(distDir))
        // Express 5 ya no acepta «*» suelto como comodín: hay que nombrar el resto de la ruta.
        app.get('/*splat', (_req, res) => {
            res.sendFile(indexPath)
        })
    }
}
