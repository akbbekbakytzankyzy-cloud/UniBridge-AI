ALTER TABLE browser_imports DROP CONSTRAINT browser_imports_origin_check;
ALTER TABLE browser_imports ADD CONSTRAINT browser_imports_origin_check CHECK (origin IN ('browser','onedrive','upload'));
