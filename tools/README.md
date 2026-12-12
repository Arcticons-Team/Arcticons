# Appfilter package export

Generate a package-to-drawable spreadsheet from the shipped icon mappings:

```sh
python3 tools/export_appfilter_packages.py > arcticons-packages.csv
```

Pass an appfilter XML path to use a different mapping, such as `newicons/appfilter.xml`.
The CSV lists one row per package. When activities in one package use different
drawables, the drawable column is blank and candidates lists all of them.
This exporter does not rename icons or install them on HyperOS.
