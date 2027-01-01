import org.gradle.api.DefaultTask;
import org.gradle.api.file.DirectoryProperty;
import org.gradle.api.file.RegularFileProperty;
import org.gradle.api.tasks.InputFile;
import org.gradle.api.tasks.OutputDirectory;
import org.gradle.api.tasks.TaskAction;

import java.io.File;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;

/**
 * Copies content.js, content.css, and app-cover.js from the repository root
 * into the APK assets. The extension files are not duplicated under android/.
 */
public abstract class SyncExtensionAssetsTask extends DefaultTask {
    @InputFile
    public abstract RegularFileProperty getContentJs();

    @InputFile
    public abstract RegularFileProperty getContentCss();

    @InputFile
    public abstract RegularFileProperty getAppCover();

    @InputFile
    public abstract RegularFileProperty getPageGraphql();

    @OutputDirectory
    public abstract DirectoryProperty getOutputDirectory();

    @TaskAction
    public void sync() throws IOException {
        File js = getContentJs().get().getAsFile();
        File css = getContentCss().get().getAsFile();
        File cover = getAppCover().get().getAsFile();
        File observer = getPageGraphql().get().getAsFile();
        if (!js.isFile()) {
            throw new IllegalStateException("Missing " + js + ". Build android/ from the x-video-tube repository.");
        }
        if (!css.isFile()) {
            throw new IllegalStateException("Missing " + css + ". Build android/ from the x-video-tube repository.");
        }
        if (!cover.isFile()) {
            throw new IllegalStateException("Missing " + cover + ". Build android/ from the x-video-tube repository.");
        }
        if (!observer.isFile()) {
            throw new IllegalStateException("Missing " + observer + ". Build android/ from the x-video-tube repository.");
        }
        File out = getOutputDirectory().get().getAsFile();
        if (!out.isDirectory() && !out.mkdirs()) {
            throw new IllegalStateException("Could not create " + out);
        }
        Files.copy(js.toPath(), new File(out, "content.js").toPath(), StandardCopyOption.REPLACE_EXISTING);
        Files.copy(css.toPath(), new File(out, "content.css").toPath(), StandardCopyOption.REPLACE_EXISTING);
        Files.copy(cover.toPath(), new File(out, "app-cover.js").toPath(), StandardCopyOption.REPLACE_EXISTING);
        Files.copy(observer.toPath(), new File(out, "page-graphql.js").toPath(), StandardCopyOption.REPLACE_EXISTING);
    }
}
