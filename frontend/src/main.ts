/**
 * @file Punto de entrada del panel: carga los estilos globales y monta la aplicación.
 */

import { mount } from 'svelte'
import '@fortawesome/fontawesome-free/css/all.min.css'
import './app.css'
import App from './App.svelte'

const target = document.getElementById('app')
if (!target) {
    throw new Error('No existe el elemento #app donde montar el panel')
}

export default mount(App, { target })
