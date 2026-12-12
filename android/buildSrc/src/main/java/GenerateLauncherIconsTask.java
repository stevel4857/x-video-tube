import org.gradle.api.DefaultTask;
import org.gradle.api.file.DirectoryProperty;
import org.gradle.api.file.RegularFileProperty;
import org.gradle.api.tasks.InputFile;
import org.gradle.api.tasks.OutputDirectory;
import org.gradle.api.tasks.TaskAction;

import java.awt.RenderingHints;
import java.awt.image.BufferedImage;
import java.io.File;
import java.io.IOException;

import javax.imageio.ImageIO;

/**
 * Scales icons/icon128.png into the launcher densities. The repo PNG is the
 * only source; nothing under android/ checks in a second icon.
 */
public abstract class GenerateLauncherIconsTask extends DefaultTask {
    @InputFile
    public abstract RegularFileProperty getSourceIcon();

    @OutputDirectory
    public abstract DirectoryProperty getOutputDirectory();

    @TaskAction
    public void generate() throws IOException {
        File source = getSourceIcon().get().getAsFile();
        if (!source.isFile()) {
            throw new IllegalStateException("Missing launcher artwork: " + source);
        }
        BufferedImage image = ImageIO.read(source);
        if (image == null) {
            throw new IllegalStateException("Could not read " + source);
        }
        File root = getOutputDirectory().get().getAsFile();
        deleteRecursively(root);
        if (!root.mkdirs() && !root.isDirectory()) {
            throw new IllegalStateException("Could not create " + root);
        }

        int[][] legacy = {
            {48}, {72}, {96}, {144}, {192}
        };
        String[] legacyDirs = {
            "mipmap-mdpi", "mipmap-hdpi", "mipmap-xhdpi", "mipmap-xxhdpi", "mipmap-xxxhdpi"
        };
        int[] foregroundSizes = {108, 162, 216, 324, 432};
        for (int i = 0; i < legacyDirs.length; i++) {
            File dir = new File(root, legacyDirs[i]);
            if (!dir.isDirectory() && !dir.mkdirs()) {
                throw new IllegalStateException("Could not create " + dir);
            }
            BufferedImage scaled = scale(image, legacy[i][0]);
            ImageIO.write(scaled, "png", new File(dir, "ic_launcher.png"));
            ImageIO.write(scaled, "png", new File(dir, "ic_launcher_round.png"));
            ImageIO.write(inset(image, foregroundSizes[i], 0.14), "png", new File(dir, "ic_launcher_foreground.png"));
        }
    }

    private static BufferedImage scale(BufferedImage src, int size) {
        BufferedImage out = new BufferedImage(size, size, BufferedImage.TYPE_INT_ARGB);
        var g = out.createGraphics();
        g.setRenderingHint(RenderingHints.KEY_INTERPOLATION, RenderingHints.VALUE_INTERPOLATION_BICUBIC);
        g.setRenderingHint(RenderingHints.KEY_RENDERING, RenderingHints.VALUE_RENDER_QUALITY);
        g.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON);
        g.drawImage(src, 0, 0, size, size, null);
        g.dispose();
        return out;
    }

    private static BufferedImage inset(BufferedImage src, int size, double fraction) {
        BufferedImage out = new BufferedImage(size, size, BufferedImage.TYPE_INT_ARGB);
        var g = out.createGraphics();
        g.setRenderingHint(RenderingHints.KEY_INTERPOLATION, RenderingHints.VALUE_INTERPOLATION_BICUBIC);
        g.setRenderingHint(RenderingHints.KEY_RENDERING, RenderingHints.VALUE_RENDER_QUALITY);
        g.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON);
        int pad = (int) (size * fraction);
        int inner = size - pad * 2;
        g.drawImage(src, pad, pad, inner, inner, null);
        g.dispose();
        return out;
    }

    private static void deleteRecursively(File file) {
        if (file == null || !file.exists()) return;
        File[] children = file.listFiles();
        if (children != null) {
            for (File child : children) deleteRecursively(child);
        }
        if (!file.delete() && file.exists()) {
            throw new IllegalStateException("Could not delete " + file);
        }
    }
}
