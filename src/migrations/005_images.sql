-- Pictures placed on the canvas (workshop notes, screenshots). The diagram refers to a picture by its id;
-- the bytes live here so that a deploy over FTP never touches them. `diagram` is where it was uploaded.
CREATE TABLE IF NOT EXISTS images (
    id          CHAR(20)     NOT NULL PRIMARY KEY,
    diagram     VARCHAR(16)  NOT NULL,
    mime        VARCHAR(32)  NOT NULL,
    data        MEDIUMBLOB   NOT NULL,
    created_by  INT UNSIGNED NULL DEFAULT NULL,
    created_at  TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
    KEY idx_diagram (diagram),
    CONSTRAINT fk_images_created_by FOREIGN KEY (created_by) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
