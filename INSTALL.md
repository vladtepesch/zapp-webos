## Build and  Install 

After cloning the repository execute

```bash
npm ci
```

to cleanly install the dependencies.

execute 

```bash
npm run copylib
```

to copy the dependencies libs to the project root directory.

## View Local in Browser

```bash
npm start
```
starts a webserver in the project root directory directly serving the web app at port 8080, so 
opening http://localhost:8080 the app can be used in browser.

Keymapping keyboard <-> Remote:
  * Arrow-Keys for D-Pad
  * Enter for Okay/D-Pad-Center
  * Escape for Back-Button


## Package and deploy for webOS TV 

### Prerequisites

Please refer LG's documentation about this https://webostv.developer.lge.com/develop/tools/cli-installation

Basic workflow:
  * on PC globally install ares cli
    ```bash
     npm install -g @webosose/ares-cli.
    ```
  * on TV: 
    * install the Developer Mode App on TV and activate Developer Mode within the App
    * restart TV
    * Open Developer Mode App and activate the key server
  * on PC
    * run `ares-setup-device`
      * select `add`,
      * enter device name lgtv (if you use a different name you need to adapt the device name in the `deploy` script in `package.json`)
      * enter devices IP adress (its shown in the Developer Mode App)
    * `ares-novacom -d lgtv --getkey` to get a ssh key
      * make sure Developer Mode app is open and "Key Server" is active
      * enter the passphrase shown in the app on the TV
    * `ares-device-info -D` now should show two devices


### Packaging for TV

Running 

```bash
npm run package
```

creates a `.build` directory with an `.ipk`-file that is the file to be installed on TV.

## Deploy to TV

Running 

```bash
npm run deploy
```

installs the newest `.ipk`-file from `.build` onto the tv.
