import React from 'react';
import { View, Image, StyleSheet, type ViewStyle } from 'react-native';

import { useTheme } from './Theme';

interface CustomImageProps {
	uri?: string;
	style?: ViewStyle;
	height: number | (undefined extends true ? number | undefined : number);
	width?: number;
	circle?: boolean;
	fallback?: string;
}

const CustomImage: React.FC<CustomImageProps> = ({
	uri,
	height,
	width,
	style,
	circle
}) => {
	const { theme } = useTheme();

	return (
		<View
			style={[
				styles.container,
				{
					width,
					height,
					backgroundColor: theme.image.placeholder,
					borderRadius: circle ? height / 2 : 6
				},
				style
			]}
		>
			<Image
				style={styles.image}
				source={{ uri: uri ? secureImageUrl(uri) : uri }}
			/>
		</View>
	);
};

export const secureImageUrl = (url: string) =>
	/^http:\/\/(localhost|127\.|10\.|192\.168\.)/.test(url)
		? url
		: url.replace(/^http:\/\//, 'https://');

const styles = StyleSheet.create({
	container: {
		overflow: 'hidden'
	},
	image: {
		height: '100%',
		width: '100%'
	}
});

export default CustomImage;
