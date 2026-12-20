"""Single source of truth for the application version.

The release workflow stamps this value from the git tag before packaging,
so released builds always report the tag they were built from.

Versionado estilo Minecraft (Java Edition clásica): 1.X.Y
  - 1  -> fijo, nunca cambia (no hay 2.0).
  - X  -> actualización grande. Se sube a mano aquí: 1.9.0 -> 1.10.0 -> 1.11.0
          (después de 1.9 viene 1.10, se comparan como números).
  - Y  -> parches. Lo sube solo el workflow en cada push a main
          (1.10.0 -> 1.10.1 -> 1.10.2). Al subir X vuelve a 0.
"""

APP_VERSION = "1.10.0"
