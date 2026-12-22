/** The lab without the app, for `vite` dev: /src/lab/music/index.html?study=… */
import { mountLab } from "./mount";

mountLab(document.getElementById("lab") as HTMLElement, window.location.search);
